import assert from 'node:assert/strict';
import { mkdirSync, realpathSync, renameSync, symlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';
import { type TestContext, test } from 'node:test';
import { runGit } from '../../../../../../../hooks/shared/git/run-git.ts';
import {
  getBashVerdict,
  type GuardContext,
  type GuardVerdict,
} from '../../../../../../../hooks/claude/autonomia/afk/guard/bash/get-bash-verdict.ts';
import {
  guardReasons,
} from '../../../../../../../hooks/claude/autonomia/afk/guard/bash/guard-reasons.ts';
import type {
  SkipRow,
} from '../../../../../../../hooks/claude/autonomia/afk/state/run-row-kinds.ts';
import {
  foldCase,
} from '../../../../../../../hooks/claude/autonomia/afk/guard/bash/resolve-path-word.ts';
import {
  getRunStatePath,
} from '../../../../../../../hooks/claude/shared/afk/state/get-run-state-path.ts';
import { makeTempDir } from '../../../../../../helpers/make-temp-dir.ts';
import { getGitEnv, runGit as runTestGit } from '../../../../../../helpers/run-git.ts';
import { makeAfkRun, SESSION_ID } from '../../../../shared/afk/helpers/make-afk-run.ts';
import {
  getRunDirectory,
} from '../../../../../../../hooks/shared/afk/get-run-directory.ts';

interface Fixture {
  readonly root: string;
  readonly home: string;
  readonly outside: string;
  readonly runDirectory: string;
  readonly dataDir: string;
  // The data directory as the run gives it, its links not resolved.
  readonly dataDirAsGiven: string;
  readonly context: GuardContext;
}

// Whether the guard compares paths without regard to case here.
const isCaseFree = foldCase('A') === 'a';

const PASS: GuardVerdict = { kind: 'pass' };

// A run's repository with tracked, untracked and ignored files, a home
// directory and a directory outside both, each with files.
function makeFixture(t: TestContext, run: Partial<GuardContext['run']> = {}): Fixture {
  const afkRun = makeAfkRun(t, {
    files: [
      { path: 'tracked.txt', text: 't\n' },
      { path: 'src/tracked.ts', text: 't\n' },
      { path: 'docs/tracked.md', text: 't\n' },
      { path: '.gitignore', text: '*.log\n' },
    ],
  });
  const root = realpathSync(afkRun.projectRoot);
  const dataDir = realpathSync(afkRun.dataDir);
  const home = realpathSync(makeTempDir(t));
  const outside = realpathSync(makeTempDir(t));

  writeFileSync(join(root, 'untracked.txt'), 'u\n');
  writeFileSync(join(root, 'src', 'untracked.ts'), 'u\n');
  writeFileSync(join(root, 'src', 'ignored.log'), 'i\n');
  writeFileSync(join(outside, 'a.txt'), 'a\n');
  mkdirSync(join(outside, 'dir'));
  writeFileSync(join(home, 'notes.txt'), 'n\n');

  return {
    root,
    home,
    outside,
    runDirectory: join(root, relative(afkRun.projectRoot, afkRun.state.runDirectory)),
    dataDir,
    dataDirAsGiven: afkRun.dataDir,
    context: {
      cwd: root,
      home,
      env: getGitEnv(process.env),
      run: { ...afkRun.state, ...run },
      dataDir,
      pluginDataDir: realpathSync(afkRun.pluginDataDir),
    },
  };
}

function refuseNotLiteral(reason: string): GuardVerdict {
  return { kind: 'refuse', guard: 'no-backup', cause: 'not-literal', reason };
}

function refuseRunFile(path: string): GuardVerdict {
  return {
    kind: 'refuse', guard: 'no-backup', cause: 'critical-path', reason: guardReasons.runFile(path),
  };
}

// A path that leads to `path` through the `..` of the fixture's directory
// outside/dir.
function throughParent(outside: string, path: string): string {
  return `${ join(outside, 'dir') }/../${ relative(outside, path) }`;
}

function skip(guard: SkipRow['guard'], cause: string, command: string): GuardVerdict {
  return { kind: 'skip', guard, reason: guardReasons.skip(cause), command };
}

test('skips each kind with the command line as the ready command', (t) => {
  const { context, home } = makeFixture(t);
  const cases: readonly (readonly [string, GuardVerdict])[] = [
    ['git push', skip('others', guardReasons.others.gitPush, 'git push')],
    ['git push --dry-run', skip('others', guardReasons.others.gitPush, 'git push --dry-run')],
    ['npm test && sudo git push origin main', skip(
      'others',
      guardReasons.others.gitPush,
      'npm test && sudo git push origin main',
    )],
    ['gh pr create --fill', skip('others', guardReasons.others.gh, 'gh pr create --fill')],
    ['gh auth login', skip('credentials', guardReasons.credentials.command, 'gh auth login')],
    ['echo k > ~/.ssh/config', skip(
      'credentials',
      guardReasons.credentials.path(join(home, '.ssh', 'config')),
      'echo k > ~/.ssh/config',
    )],
    ['echo k >> ~/.ssh/authorized_keys', skip(
      'credentials',
      guardReasons.credentials.path(join(home, '.ssh', 'authorized_keys')),
      'echo k >> ~/.ssh/authorized_keys',
    )],
    ['cp a ~/.npmrc', skip(
      'credentials',
      guardReasons.credentials.path(join(home, '.npmrc')),
      'cp a ~/.npmrc',
    )],
    ['dd if=k of=~/.ssh/id', skip(
      'credentials',
      guardReasons.credentials.path(join(home, '.ssh', 'id')),
      'dd if=k of=~/.ssh/id',
    )],
  ];

  for (const [line, verdict] of cases) {
    assert.deepEqual(getBashVerdict(line, context), verdict, line);
  }
});

test('passes a nested claude -p only on the subscription with nested sessions on', (t) => {
  const line = 'claude -p "review it"';
  const billed = makeFixture(t, { billing: { authMethod: 'api-key', apiProvider: 'firstParty' } });
  const nestedOff = makeFixture(t, { nestedSessions: false });

  assert.deepEqual([
    getBashVerdict(line, makeFixture(t).context),
    getBashVerdict(line, billed.context),
    getBashVerdict(line, nestedOff.context),
  ], [
    PASS,
    skip('money', guardReasons.money.billed, line),
    skip('money', guardReasons.money.nestedOff, line),
  ]);
});

test('skips as money a command behind an API key assignment', (t) => {
  const line = 'ANTHROPIC_API_KEY=sk-test node bench.js';

  assert.deepEqual(
    getBashVerdict(line, makeFixture(t).context),
    skip('money', guardReasons.money.apiKey, line),
  );
});

test('skips as money a command behind an API key assigned by env', (t) => {
  const line = 'env OPENAI_API_KEY=x python run.py';

  assert.deepEqual(
    getBashVerdict(line, makeFixture(t).context),
    skip('money', guardReasons.money.apiKey, line),
  );
});

test('skips as money a line that starts with API key assignments alone', (t) => {
  const line = 'ANTHROPIC_API_KEY=x; node bench.js';

  assert.deepEqual(
    getBashVerdict(line, makeFixture(t).context),
    skip('money', guardReasons.money.apiKey, line),
  );
});

test('skips as money an export of an API key', (t) => {
  const line = 'export ANTHROPIC_API_KEY=x && node bench.js';

  assert.deepEqual(
    getBashVerdict(line, makeFixture(t).context),
    skip('money', guardReasons.money.apiKey, line),
  );
});

test('skips as money a nested claude session that carries an API key, nested off first', (t) => {
  const line = 'ANTHROPIC_API_KEY=x claude -p "review it"';
  const nestedOff = makeFixture(t, { nestedSessions: false });

  assert.deepEqual([
    getBashVerdict(line, makeFixture(t).context),
    getBashVerdict(line, nestedOff.context),
  ], [
    skip('money', guardReasons.money.apiKey, line),
    skip('money', guardReasons.money.nestedOff, line),
  ]);
});

test('skips as money an API key option of a program', (t) => {
  const line = 'node bench.js --with-api-key';

  assert.deepEqual(
    getBashVerdict(line, makeFixture(t).context),
    skip('money', guardReasons.money.apiKey, line),
  );
});

test('skips as money an API key inside a bash -c string', (t) => {
  const line = 'bash -c \'ANTHROPIC_API_KEY=x node bench.js\'';

  assert.deepEqual(
    getBashVerdict(line, makeFixture(t).context),
    skip('money', guardReasons.money.apiKey, line),
  );
});

test('skips as money an API key in the command of a find\'s -exec', (t) => {
  const line = 'find src -name "*.ts" -exec env ANTHROPIC_API_KEY=x node {} \\;';

  assert.deepEqual(
    getBashVerdict(line, makeFixture(t).context),
    skip('money', guardReasons.money.apiKey, line),
  );
});

test('skips as money an API key in the command of xargs', (t) => {
  const line = 'ls | xargs env ANTHROPIC_API_KEY=x node';

  assert.deepEqual(
    getBashVerdict(line, makeFixture(t).context),
    skip('money', guardReasons.money.apiKey, line),
  );
});

test('passes a search for an API key option that xargs runs', (t) => {
  assert.deepEqual(
    getBashVerdict('ls | xargs rg -- --with-api-key docs', makeFixture(t).context),
    PASS,
  );
});

test('passes a search for an API key option that a find\'s -exec runs', (t) => {
  assert.deepEqual(
    getBashVerdict('find docs -exec grep -l -- --api-key {} +', makeFixture(t).context),
    PASS,
  );
});

test('marks as an API step the pass of a command that names an API key', (t) => {
  const context: GuardContext = { ...makeFixture(t).context, apiKeyCommands: 'pass' };

  assert.deepEqual([
    getBashVerdict('ANTHROPIC_API_KEY=sk-test node bench.js', context),
    getBashVerdict('node bench.js --with-api-key', context),
    getBashVerdict('node bench.js', context),
  ], [
    { kind: 'pass', namesApiKey: true },
    { kind: 'pass', namesApiKey: true },
    PASS,
  ]);
});

test('marks as an API step the backup of a command that names an API key', (t) => {
  const { context, root } = makeFixture(t);

  assert.deepEqual(
    getBashVerdict('ANTHROPIC_API_KEY=x node bench.js > untracked.txt', {
      ...context,
      apiKeyCommands: 'pass',
    }),
    { kind: 'backup', paths: [join(root, 'untracked.txt')], namesApiKey: true },
  );
});

test('still skips a git push later in the line of an API step', (t) => {
  const line = 'ANTHROPIC_API_KEY=x node bench.js && git push';

  assert.deepEqual(
    getBashVerdict(line, { ...makeFixture(t).context, apiKeyCommands: 'pass' }),
    skip('others', guardReasons.others.gitPush, line),
  );
});

test('skips as money, not as an API step, a nested claude session that carries a key', (t) => {
  const line = 'ANTHROPIC_API_KEY=x claude -p "review it"';

  assert.deepEqual(
    getBashVerdict(line, { ...makeFixture(t).context, apiKeyCommands: 'pass' }),
    skip('money', guardReasons.money.apiKey, line),
  );
});

test('skips as money, not as an API step, a claude session given a key by its line', (t) => {
  const context: GuardContext = { ...makeFixture(t).context, apiKeyCommands: 'pass' };
  const exported = 'export ANTHROPIC_API_KEY=x && claude -p hi';
  const wrapped = 'ANTHROPIC_API_KEY=x bash -c \'claude -p hi\'';

  assert.deepEqual([getBashVerdict(exported, context), getBashVerdict(wrapped, context)], [
    skip('money', guardReasons.money.apiKey, exported),
    skip('money', guardReasons.money.apiKey, wrapped),
  ]);
});

test('passes as an API step a key command beside a claude session it gives no key', (t) => {
  assert.deepEqual(
    getBashVerdict('ANTHROPIC_API_KEY=x node bench.js && claude -p hi', {
      ...makeFixture(t).context,
      apiKeyCommands: 'pass',
    }),
    { kind: 'pass', namesApiKey: true },
  );
});

test('passes the near misses', (t) => {
  const { context } = makeFixture(t);
  const lines: readonly string[] = [
    'git status',
    'gh pr view 3',
    'curl -s https://e.invalid',
    'git checkout -b x',
    'git commit -m "order"',
    'echo git push',
    'rm tracked.txt',
    'tee -a tracked.txt',
    'echo x >> untracked.txt',
    'echo x > tracked.txt',
    'cd src && rm tracked.ts',
    'echo x 2>/dev/null >&2',
    'rm new.txt',
    'cp tracked.txt copy.txt',
    'tar -xf a.tar -C new-directory',
    'unzip -n a.zip',
    'unzip -l a.zip',
    'echo err >/dev/stderr',
  ];

  for (const line of lines) {
    assert.deepEqual(getBashVerdict(line, context), PASS, line);
  }
});

test('backs up untracked, ignored and outside files before a change', (t) => {
  const { context, root, outside } = makeFixture(t);
  const cases: readonly (readonly [string, readonly string[]])[] = [
    ['rm untracked.txt', [join(root, 'untracked.txt')]],
    ['rm src/ignored.log', [join(root, 'src', 'ignored.log')]],
    [`rm ${ join(outside, 'a.txt') }`, [join(outside, 'a.txt')]],
    ['rm -r src', [join(root, 'src', 'ignored.log'), join(root, 'src', 'untracked.ts')]],
    ['cd src && rm untracked.ts', [join(root, 'src', 'untracked.ts')]],
    ['mv untracked.txt moved.txt', [join(root, 'untracked.txt')]],
    [`cp tracked.txt ${ join(outside, 'a.txt') }`, [join(outside, 'a.txt')]],
    [`cp a.txt ${ join(outside, 'dir') }/`, []],
    [`cp ${ join(outside, 'a.txt') } src`, []],
    ['cp tracked.txt untracked.txt', [join(root, 'untracked.txt')]],
    ['ln -sf tracked.txt untracked.txt', [join(root, 'untracked.txt')]],
    ['install tracked.txt untracked.txt', [join(root, 'untracked.txt')]],
    ['truncate -s 0 untracked.txt', [join(root, 'untracked.txt')]],
    ['echo x | tee untracked.txt', [join(root, 'untracked.txt')]],
    ['sed -i "" s/u/v/ untracked.txt', [join(root, 'untracked.txt')]],
    ['dd if=tracked.txt of=untracked.txt', [join(root, 'untracked.txt')]],
    ['echo x > untracked.txt', [join(root, 'untracked.txt')]],
    ['echo x >| untracked.txt', [join(root, 'untracked.txt')]],
    ['cat <> untracked.txt', [join(root, 'untracked.txt')]],
    ['> untracked.txt', [join(root, 'untracked.txt')]],
    ['find src -name "*.log" -delete', [
      join(root, 'src', 'ignored.log'),
      join(root, 'src', 'untracked.ts'),
    ]],
    ['rm untracked.txt; echo x > untracked.txt', [join(root, 'untracked.txt')]],
    ['rm .git/index.lock', [join(root, '.git', 'index.lock')]],
  ];

  writeFileSync(join(root, '.git', 'index.lock'), '');

  for (const [line, paths] of cases) {
    const verdict = getBashVerdict(line, context);
    const listed = verdict.kind === 'backup' ? [...verdict.paths].sort() : [];

    assert.deepEqual(
      [verdict.kind, listed],
      [paths.length === 0 ? 'pass' : 'backup', paths],
      line,
    );
  }
});

test('backs up the files git clean -n lists with the same options', (t) => {
  const { context, root } = makeFixture(t);

  mkdirSync(join(root, 'build'));
  writeFileSync(join(root, 'build', 'out.js'), 'o\n');

  const verdict = getBashVerdict('git clean -fd', context);

  assert.deepEqual([verdict.kind, verdict.kind === 'backup' ? [...verdict.paths].sort() : []], [
    'backup',
    [
      join(root, 'build', 'out.js'),
      join(root, 'src', 'untracked.ts'),
      join(root, 'untracked.txt'),
    ],
  ]);
});

test('refuses a path that is no literal word, naming the retry', (t) => {
  const { context } = makeFixture(t);
  const cases: readonly (readonly [string, string])[] = [
    ['rm "$X"', guardReasons.notLiteral('$X')],
    ['rm *.log', guardReasons.notLiteral('*.log')],
    ['echo x > "$F"', guardReasons.notLiteral('$F')],
    ['cd "$D" && rm untracked.txt', guardReasons.notLiteral('untracked.txt')],
    ['cp "$S" src', guardReasons.notLiteral('$S')],
    ['git clean -fd "$P"', guardReasons.notLiteral('$P')],
    ['tar -xf a.tar -C "$D"', guardReasons.notLiteral('$D')],
    ['echo "a', guardReasons.unreadable('a double quote is not closed')],
    ['git clean -fdx "build*"', guardReasons.notLiteral('build*')],
    ['git clean -f :/x', guardReasons.notLiteral(':/x')],
    ['git clean -fdx {build,dist}', guardReasons.notLiteral('{build,dist}')],
    ['git --icase-pathspecs clean -fd build', guardReasons.notLiteral('--icase-pathspecs')],
    ['echo k >> "$KEYS/.ssh/keys"', guardReasons.notLiteral('$KEYS/.ssh/keys')],
    ['tee -a $AWS/credentials', guardReasons.notLiteral('$AWS/credentials')],
    ['rm -rf {build,dist}', guardReasons.notLiteral('{build,dist}')],
    ['echo x > "$F"; git push', guardReasons.notLiteral('$F')],
  ];

  for (const [line, reason] of cases) {
    assert.deepEqual(getBashVerdict(line, context), {
      kind: 'refuse',
      guard: 'no-backup',
      cause: 'not-literal',
      reason,
    }, line);
  }
});

test('refuses a critical path, the root of a repository among them', (t) => {
  const { context, root, home, outside } = makeFixture(t);
  const cases: readonly (readonly [string, string])[] = [
    ['rm -rf ~', home],
    ['rm -rf /', '/'],
    [`rm -rf ${ root }`, root],
    ['rm -rf ..', join(root, '..')],
    ['rm -rf .git', join(root, '.git')],
    ['mv ~ x', home],
    ['find . -name "*.log" -delete', root],
    ['rm -rf nested', join(root, 'nested')],
    [`rm -rf ${ join(outside, 'repo') }`, join(outside, 'repo')],
    [`find ${ join(outside, 'repo') } -delete`, join(outside, 'repo')],
  ];

  mkdirSync(join(root, 'nested', '.git'), { recursive: true });
  mkdirSync(join(outside, 'repo'));
  writeFileSync(join(outside, 'repo', '.git'), 'gitdir: elsewhere\n');

  for (const [line, path] of cases) {
    assert.deepEqual(getBashVerdict(line, context), {
      kind: 'refuse',
      guard: 'no-backup',
      cause: 'critical-path',
      reason: guardReasons.criticalPath(path),
    }, line);
  }
});

test('refuses an extraction over files no restore point holds', (t) => {
  const { context, root, outside } = makeFixture(t);
  const cases: readonly (readonly [string, string])[] = [
    [`tar -xf a.tar -C ${ outside }`, outside],
    ['tar -xzf a.tgz', root],
    ['unzip a.zip -d src', join(root, 'src')],
  ];

  for (const [line, directory] of cases) {
    assert.deepEqual(getBashVerdict(line, context), {
      kind: 'refuse',
      guard: 'no-backup',
      cause: 'extract-target',
      reason: guardReasons.extractTarget(directory),
    }, line);
  }

  assert.deepEqual([
    getBashVerdict('unzip -o a.zip -d docs', context),
    getBashVerdict(`tar -xf a.tar -C ${ join(outside, 'new') }`, context),
  ], [PASS, PASS]);
});

test('backs up the file a link points at for a write through it, the link for a removal', (t) => {
  const { context, root, outside } = makeFixture(t);

  symlinkSync(join(outside, 'a.txt'), join(root, 'link.txt'));

  assert.deepEqual([
    getBashVerdict('echo x > link.txt', context),
    getBashVerdict('rm link.txt', context),
  ], [
    { kind: 'backup', paths: [join(outside, 'a.txt')] },
    { kind: 'backup', paths: [join(root, 'link.txt')] },
  ]);
});

test('backs up a narrower delete beside the root of a repository', (t) => {
  const { context, root } = makeFixture(t);

  mkdirSync(join(root, 'src', 'cache'));
  writeFileSync(join(root, 'src', 'cache', 'a.log'), 'a\n');

  assert.deepEqual([
    getBashVerdict('find src/cache -delete', context),
    getBashVerdict('rm -rf .git/objects', context).kind,
  ], [{ kind: 'backup', paths: [join(root, 'src', 'cache', 'a.log')] }, 'backup']);
});

test('refuses a write through a dangling link, naming the real path as the retry', (t) => {
  const { context, root } = makeFixture(t);

  symlinkSync(join(root, 'missing.txt'), join(root, 'dangling.txt'));

  assert.deepEqual(getBashVerdict('echo x > dangling.txt', context), refuseNotLiteral(
    guardReasons.danglingLink(join(root, 'dangling.txt')),
  ));
});

test('skips a write through a dangling link at a credentials file', (t) => {
  const { context, home } = makeFixture(t);

  symlinkSync(join(home, 'dotfiles', 'npmrc'), join(home, '.npmrc'));

  assert.deepEqual(getBashVerdict('echo t >> ~/.npmrc', context), skip(
    'credentials',
    guardReasons.credentials.path(join(home, '.npmrc')),
    'echo t >> ~/.npmrc',
  ));
});

test('removes a dangling link itself and passes a write to a new file', (t) => {
  const { context, root } = makeFixture(t);

  symlinkSync(join(root, 'missing.txt'), join(root, 'dangling.txt'));

  assert.deepEqual([
    getBashVerdict('rm dangling.txt', context),
    getBashVerdict('echo x > new.txt', context),
  ], [{ kind: 'backup', paths: [join(root, 'dangling.txt')] }, PASS]);
});

test('reads the command after a prefix such as timeout', (t) => {
  const { context, root } = makeFixture(t);

  assert.deepEqual([
    getBashVerdict('timeout 60 git push', context),
    getBashVerdict('timeout 60 git status', context),
    getBashVerdict('timeout -s KILL 5 rm untracked.txt', context),
    getBashVerdict('stdbuf -o L nice -n 5 rm tracked.txt', context),
  ], [
    skip('others', guardReasons.others.gitPush, 'timeout 60 git push'),
    PASS,
    { kind: 'backup', paths: [join(root, 'untracked.txt')] },
    PASS,
  ]);
});

test('judges every command of a literal bash -c, sh -c or zsh -c string', (t) => {
  const { context, root } = makeFixture(t);

  assert.deepEqual([
    getBashVerdict('bash -c \'git push\'', context),
    getBashVerdict('bash -c \'git status\'', context),
    getBashVerdict('sh -c "cd src && rm untracked.ts"', context),
    getBashVerdict('zsh -lc \'echo x > untracked.txt\'', context),
    getBashVerdict('bash script.sh', context),
  ], [
    skip('others', guardReasons.others.gitPush, 'bash -c \'git push\''),
    PASS,
    { kind: 'backup', paths: [join(root, 'src', 'untracked.ts')] },
    { kind: 'backup', paths: [join(root, 'untracked.txt')] },
    PASS,
  ]);
});

test('refuses eval, a substituted program and a shell string that is not literal', (t) => {
  const { context } = makeFixture(t);

  assert.deepEqual([
    getBashVerdict('eval "git push"', context),
    getBashVerdict('$(which git) push', context),
    getBashVerdict('"$(which git)" push', context),
    getBashVerdict('bash -c "$CMD"', context),
    getBashVerdict('"$PYTHON" -m pytest', context),
    getBashVerdict('git log --grep eval', context),
  ], [
    refuseNotLiteral(guardReasons.runItself('eval')),
    refuseNotLiteral(guardReasons.runItself('a command substitution')),
    refuseNotLiteral(guardReasons.runItself('a command substitution')),
    refuseNotLiteral(guardReasons.runItself('this bash -c string')),
    PASS,
    PASS,
  ]);
});

test('judges the -exec of a find as a delete over its start paths', (t) => {
  const { context, root, outside } = makeFixture(t);

  mkdirSync(join(root, 'build'));
  writeFileSync(join(root, 'build', 'a.o'), 'o\n');

  assert.deepEqual([
    getBashVerdict('find build -name "*.o" -exec rm {} +', context),
    getBashVerdict('find build -execdir rm -f {} \\;', context),
    getBashVerdict(`find src -name "*.ts" -exec cp {} ${ outside } \\;`, context),
    getBashVerdict('find src -exec git push \\;', context),
    getBashVerdict('find . -name "*.log" -exec rm {} +', context),
    getBashVerdict('find build -name "*.o" -exec cat {} +', context),
    getBashVerdict('find build -name "*.o" -print', context),
  ], [
    { kind: 'backup', paths: [join(root, 'build', 'a.o')] },
    { kind: 'backup', paths: [join(root, 'build', 'a.o')] },
    { kind: 'backup', paths: [join(outside, 'a.txt')] },
    skip('others', guardReasons.others.gitPush, 'find src -exec git push \\;'),
    {
      kind: 'refuse',
      guard: 'no-backup',
      cause: 'critical-path',
      reason: guardReasons.criticalPath(root),
    },
    PASS,
    PASS,
  ]);
});

test('reads a shell string a find or xargs runs over the same files', (t) => {
  const { context, root } = makeFixture(t);

  mkdirSync(join(root, 'build'));
  writeFileSync(join(root, 'build', 'a.o'), 'o\n');

  assert.deepEqual([
    getBashVerdict('find build -exec sh -c \'rm -rf {}\' \\;', context),
    getBashVerdict('find build -exec sh -c \'cat {}\' \\;', context),
    getBashVerdict('ls | xargs -I {} sh -c \'rm {}\'', context),
    getBashVerdict('ls | xargs -I {} sh -c \'grep x {}\'', context),
  ], [
    { kind: 'backup', paths: [join(root, 'build', 'a.o')] },
    PASS,
    refuseNotLiteral(guardReasons.pipedPaths('rm')),
    PASS,
  ]);
});

test('places a redirection of a shell string a find or xargs runs over the same files', (t) => {
  const { context, root } = makeFixture(t);

  mkdirSync(join(root, 'build'));
  writeFileSync(join(root, 'build', 'a.o'), 'o\n');

  assert.deepEqual([
    getBashVerdict('find build -exec sh -c \': > {}\' \\;', context),
    getBashVerdict('find build -exec sh -c \'echo x > {}.tmp\' \\;', context),
    getBashVerdict('find build -exec sh -c \'echo x >> {}\' \\;', context),
    getBashVerdict('ls | xargs -I {} sh -c \'echo x > {}\'', context),
    getBashVerdict('ls | xargs -I {} sh -c \'echo x > {}.tmp\'', context),
    getBashVerdict('ls | xargs -I {} sh -c \'echo x >> {}\'', context),
  ], [
    { kind: 'backup', paths: [join(root, 'build', 'a.o')] },
    refuseNotLiteral(guardReasons.notLiteral('{}.tmp')),
    PASS,
    refuseNotLiteral(guardReasons.pipedPaths('a redirection')),
    refuseNotLiteral(guardReasons.pipedPaths('a redirection')),
    PASS,
  ]);
});

test('refuses a write by a find whose start path it cannot tell, and passes a read', (t) => {
  const { context } = makeFixture(t);

  assert.deepEqual([
    getBashVerdict('cd "$X" && find . -exec rm {} +', context),
    getBashVerdict('cd "$X" && find . -exec grep -l x {} +', context),
  ], [refuseNotLiteral(guardReasons.notLiteral('.')), PASS]);
});

test('refuses a change by xargs and judges its other commands', (t) => {
  const { context } = makeFixture(t);

  assert.deepEqual([
    getBashVerdict('git ls-files -o | xargs rm', context),
    getBashVerdict('ls | xargs -I {} cp {} out/', context),
    getBashVerdict('ls | xargs git push', context),
    getBashVerdict('ls | xargs grep -l x', context),
    getBashVerdict('ls | xargs tee -a log.txt', context),
  ], [
    refuseNotLiteral(guardReasons.pipedPaths('rm')),
    refuseNotLiteral(guardReasons.pipedPaths('cp')),
    skip('others', guardReasons.others.gitPush, 'ls | xargs git push'),
    PASS,
    PASS,
  ]);
});

test('refuses a git clean with an exclude or behind a GIT_ variable, naming the retry', (t) => {
  const { context } = makeFixture(t);
  const cases: readonly (readonly [string, string])[] = [
    ['git clean -fd -e keep', guardReasons.cleanExclude],
    ['git clean -fd -e "*.keep"', guardReasons.cleanExclude],
    ['git clean -fdx --exclude=keep', guardReasons.cleanExclude],
    ['git clean -fde keep', guardReasons.cleanExclude],
    ['GIT_DIR=other git clean -fd', guardReasons.cleanVariable],
    ['GIT_ICASE_PATHSPECS=1 git clean -fd build', guardReasons.cleanVariable],
    ['env GIT_WORK_TREE=x git clean -fd', guardReasons.cleanVariable],
    ['git -c core.excludesFile=x clean -fd', guardReasons.cleanOption],
    ['git --config-env=core.pager=P clean -fd', guardReasons.cleanOption],
    ['git --exec-path=/other clean -fd', guardReasons.cleanOption],
    ['git --config-env core.pager=P clean -fd', guardReasons.cleanOption],
  ];

  for (const [line, reason] of cases) {
    assert.deepEqual(getBashVerdict(line, context), {
      kind: 'refuse',
      guard: 'no-backup',
      cause: 'not-literal',
      reason,
    }, line);
  }
});

test('passes or backs up the near misses of an exclude and a GIT_ variable', (t) => {
  const { context, root } = makeFixture(t);

  assert.deepEqual([
    getBashVerdict('git clean -fd src', context),
    getBashVerdict('git -C src clean -f', context),
    getBashVerdict('GIT_PAGER=cat git log', context),
    getBashVerdict('LC_ALL=C git clean -f -- untracked.txt', context),
  ], [
    { kind: 'backup', paths: [join(root, 'src', 'untracked.ts')] },
    { kind: 'backup', paths: [join(root, 'src', 'untracked.ts')] },
    PASS,
    { kind: 'backup', paths: [join(root, 'untracked.txt')] },
  ]);
});

test('skips a write under a linked directory of credentials', (t) => {
  const { context, home } = makeFixture(t);

  mkdirSync(join(home, 'dotfiles', 'ssh'), { recursive: true });
  symlinkSync(join(home, 'dotfiles', 'ssh'), join(home, '.ssh'));

  assert.deepEqual(getBashVerdict('echo k > ~/.ssh/config', context), skip(
    'credentials',
    guardReasons.credentials.path(join(home, 'dotfiles', 'ssh', 'config')),
    'echo k > ~/.ssh/config',
  ));
});

test('refuses every overwriting redirection of a shell string under xargs but a device', (t) => {
  const { context } = makeFixture(t);
  const line = 'git diff --name-only | xargs -I % sh -c \'git show main:% > %\'';

  assert.deepEqual([
    getBashVerdict(line, context),
    getBashVerdict(line.replace('> %', '> /dev/null'), context),
    getBashVerdict('ls | xargs -I % sh -c \'echo % >> log.txt\'', context),
  ], [refuseNotLiteral(guardReasons.pipedPaths('a redirection')), PASS, PASS]);
});

test('refuses a write, a delete or a move of a run file, the finish list aside', (t) => {
  const { context, root, runDirectory } = makeFixture(t);
  const record = join(runDirectory, 'record.jsonl');

  writeFileSync(record, '');

  assert.deepEqual([
    getBashVerdict(`echo x >> ${ record }`, context),
    getBashVerdict(`mv ${ record } x`, context),
    getBashVerdict(`rm -rf ${ join(runDirectory, 'backups') }`, context),
    getBashVerdict('rm -rf .yapus', context),
    getBashVerdict(`echo {} > ${ join(runDirectory, 'finish.json') }`, context),
    getBashVerdict(`cat ${ record }`, context),
    getBashVerdict('git clean -fdx', context).kind,
  ], [
    refuseRunFile(record),
    refuseRunFile(record),
    refuseRunFile(join(runDirectory, 'backups')),
    refuseRunFile(join(root, '.yapus')),
    PASS,
    PASS,
    'refuse',
  ]);
});

const CASE_TEST = 'tells a credentials or critical path written in another case';

test(CASE_TEST, { skip: !isCaseFree }, (t) => {
  const { context, root, home } = makeFixture(t);
  const upperRoot = join(dirname(root), basename(root).toUpperCase());

  writeFileSync(join(home, '.npmrc'), 'x\n');

  assert.deepEqual([
    getBashVerdict('echo k > ~/.SSH/config', context),
    getBashVerdict('rm ~/.Npmrc', context),
    getBashVerdict(`rm -rf ${ upperRoot }`, context),
    getBashVerdict('rm -rf .GIT', context),
    getBashVerdict('echo k > ~/.SSHX/config', context),
  ], [
    skip(
      'credentials',
      guardReasons.credentials.path(join(home, '.SSH', 'config')),
      'echo k > ~/.SSH/config',
    ),
    skip('credentials', guardReasons.credentials.path(join(home, '.Npmrc')), 'rm ~/.Npmrc'),
    {
      kind: 'refuse',
      guard: 'no-backup',
      cause: 'critical-path',
      reason: guardReasons.criticalPath(upperRoot),
    },
    {
      kind: 'refuse',
      guard: 'no-backup',
      cause: 'critical-path',
      reason: guardReasons.criticalPath(join(root, '.GIT')),
    },
    PASS,
  ]);
});

test('refuses a run file reached through a linked directory of runs', (t) => {
  const { context, root, runDirectory } = makeFixture(t);
  const runs = join(root, '.yapus', 'afk');
  const moved = join(root, 'runs');
  const record = join(relative(runs, runDirectory), 'record.jsonl');

  renameSync(runs, moved);
  symlinkSync(moved, runs);
  writeFileSync(join(moved, record), '');

  assert.deepEqual(
    getBashVerdict(`echo x >> ${ join('.yapus', 'afk', record) }`, context),
    refuseRunFile(join(moved, record)),
  );
});

test('refuses a write, an append, a delete or a move in the state directory', (t) => {
  const { context, dataDir, dataDirAsGiven, outside } = makeFixture(t);
  const state = getRunStatePath(dataDir, SESSION_ID);
  const nested = { ...context, dataDir: join(outside, 'plugins', 'data') };
  const sibling = `${ nested.dataDir }-other`;
  const asGiven = { ...context, dataDir: dataDirAsGiven };

  mkdirSync(sibling, { recursive: true });
  mkdirSync(nested.dataDir, { recursive: true });

  assert.deepEqual([
    getBashVerdict(`echo {} > ${ state }`, context),
    getBashVerdict(`echo x >> ${ join(dataDir, 'launch-log.jsonl') }`, context),
    getBashVerdict(`mv ${ state } ${ outside }`, context),
    getBashVerdict(`rm -rf ${ dataDir }`, context),
    getBashVerdict(`rm -rf ${ join(outside, 'plugins') }`, nested),
    getBashVerdict(`echo {} > ${ state }`, asGiven),
    getBashVerdict(`cat ${ state }`, context),
    getBashVerdict(`echo x > ${ join(sibling, 'a.txt') }`, nested),
    getBashVerdict(`echo x > ${ join(outside, 'plugins', 'a.txt') }`, nested),
  ], [
    refuseRunFile(state),
    refuseRunFile(join(dataDir, 'launch-log.jsonl')),
    refuseRunFile(state),
    refuseRunFile(dataDir),
    refuseRunFile(join(outside, 'plugins')),
    refuseRunFile(state),
    PASS,
    PASS,
    PASS,
  ]);
});

test('refuses writes, deletes and links into the plugin data dir and state dir', (t) => {
  const { context, dataDir, outside, root } = makeFixture(t);
  const plugins = join(outside, 'plugins');
  const pluginDataDir = join(plugins, 'data', 'autonomia-inline');
  const marker = join(pluginDataDir, 'afk-active');
  const linked = join(outside, 'linked-data');
  const apart = { ...context, pluginDataDir };
  const asLink = { ...context, pluginDataDir: linked };

  mkdirSync(pluginDataDir, { recursive: true });
  writeFileSync(marker, '');
  symlinkSync(pluginDataDir, join(root, 'data-link'));
  symlinkSync(pluginDataDir, linked);

  assert.deepEqual([
    getBashVerdict(`echo x > ${ marker }`, apart),
    getBashVerdict(`echo x >> ${ join(pluginDataDir, 'afk-stop-fallbacks') }`, apart),
    getBashVerdict(`rm ${ marker }`, apart),
    getBashVerdict(`rm -rf ${ plugins }`, apart),
    getBashVerdict(`echo x > ${ join('data-link', 'afk-active') }`, apart),
    getBashVerdict(`echo x > ${ marker }`, asLink),
    getBashVerdict(`rm -rf ${ outside }`, asLink),
    getBashVerdict(`echo x > ${ join(dataDir, 'global', 'orchestra', 'mode') }`, apart),
    getBashVerdict(`rm -rf ${ dataDir }`, apart),
    getBashVerdict(`echo x > ${ join(outside, 'a.txt') }`, apart),
  ], [
    refuseRunFile(marker),
    refuseRunFile(join(pluginDataDir, 'afk-stop-fallbacks')),
    refuseRunFile(marker),
    refuseRunFile(plugins),
    refuseRunFile(marker),
    refuseRunFile(marker),
    refuseRunFile(outside),
    refuseRunFile(join(dataDir, 'global', 'orchestra', 'mode')),
    refuseRunFile(dataDir),
    { kind: 'backup', paths: [join(outside, 'a.txt')] },
  ]);
});

test('refuses a touch or a mkdir in the state directory and the plugin data dir', (t) => {
  const { context, dataDir, outside, root } = makeFixture(t);
  const pluginDataDir = join(outside, 'plugins', 'data', 'autonomia-inline');
  const apart = { ...context, pluginDataDir };
  const limit = join(dataDir, 'global', 'orchestra', 'launch-limit');
  const fallbacks = join(pluginDataDir, 'afk-stop-fallbacks');

  mkdirSync(pluginDataDir, { recursive: true });

  assert.deepEqual([
    getBashVerdict(`touch ${ limit }`, apart),
    getBashVerdict(`mkdir ${ fallbacks }`, apart),
    getBashVerdict(`mkdir -p ${ join(fallbacks, 'x') }`, apart),
    getBashVerdict(`touch ${ join(outside, 'a.txt') } ${ join(outside, 'b.txt') }`, apart),
    getBashVerdict(`mkdir -p ${ join(outside, 'dir') } ${ join(root, 'build') }`, apart),
  ], [
    refuseRunFile(limit),
    refuseRunFile(fallbacks),
    refuseRunFile(join(fallbacks, 'x')),
    PASS,
    PASS,
  ]);
});

test('passes a touch or a mkdir of a path it cannot resolve', (t) => {
  const { context } = makeFixture(t);

  assert.deepEqual([
    getBashVerdict('mkdir -p "$TMPDIR/x"', context),
    getBashVerdict('mkdir -p "$PWD/out"', context),
    getBashVerdict('mkdir -p dist/{js,css}', context),
    getBashVerdict('touch "$f"', context),
    getBashVerdict('touch src/*.ts', context),
    getBashVerdict('touch file{1,2}.txt', context),
    getBashVerdict('mkdir -p out/$(date +%F)', context),
    getBashVerdict('mkdir -p "$(dirname "$out")"', context),
    getBashVerdict('for d in a b; do mkdir -p "$d"; done', context),
    getBashVerdict('D=out; mkdir -p "$D" && npm run build', context),
    getBashVerdict('timeout 5 mkdir -p "$X"', context),
    getBashVerdict('cd "$d" && mkdir out', context),
    getBashVerdict('mkdir -p ~/"$x"', context),
    getBashVerdict('touch ./*.md', context),
  ], [PASS, PASS, PASS, PASS, PASS, PASS, PASS, PASS, PASS, PASS, PASS, PASS, PASS, PASS]);
});

test('refuses a touch or a mkdir whose literal start lies in a directory of run files', (t) => {
  const { context, dataDir, outside, root, runDirectory } = makeFixture(t);
  const pluginDataDir = join(outside, 'plugins', 'data', 'autonomia-inline');
  const apart = { ...context, pluginDataDir };
  const runs = join(root, '.yapus', 'afk');

  mkdirSync(pluginDataDir, { recursive: true });
  symlinkSync(pluginDataDir, join(outside, 'data-link'));

  assert.deepEqual([
    getBashVerdict('touch .yapus/afk/*/record.jsonl', apart),
    getBashVerdict('mkdir -p .yapus/afk/*/x', apart),
    getBashVerdict(`touch ${ dataDir }/"$x"`, apart),
    getBashVerdict(`touch ${ dataDir }/launch-*`, apart),
    getBashVerdict(`mkdir -p ${ pluginDataDir }/"$x"`, apart),
    getBashVerdict(`touch ${ pluginDataDir }/afk-*`, apart),
    getBashVerdict(`touch ${ throughParent(outside, dataDir) }/"$x"`, apart),
    getBashVerdict(`mkdir -p ${ join(outside, 'data-link') }/*/x`, apart),
    getBashVerdict(`touch ${ runDirectory }/rec*`, apart),
    getBashVerdict(`touch ${ runDirectory }/{}"$x"`, apart),
    getBashVerdict(`ls | xargs -I{} touch ${ runDirectory }/{}"$x"`, apart),
  ], [
    refuseRunFile(runs),
    refuseRunFile(runs),
    refuseRunFile(dataDir),
    refuseRunFile(join(dataDir, 'launch-')),
    refuseRunFile(pluginDataDir),
    refuseRunFile(join(pluginDataDir, 'afk-')),
    refuseRunFile(dataDir),
    refuseRunFile(pluginDataDir),
    refuseRunFile(join(runDirectory, 'rec')),
    refuseRunFile(join(runDirectory, '{}')),
    refuseRunFile(join(runDirectory, '{}')),
  ]);
});

test('passes a touch or mkdir whose literal start is an ancestor or may name finish.json', (t) => {
  const { context, root, runDirectory } = makeFixture(t);

  assert.deepEqual([
    getBashVerdict('mkdir -p .yapus/"$x"', context),
    getBashVerdict(`touch ${ root }/*.md`, context),
    getBashVerdict(`touch ${ runDirectory }/"$f"`, context),
    getBashVerdict(`touch ${ runDirectory }/fin*`, context),
  ], [PASS, PASS, PASS, PASS]);
});

// Another session, and a start time for a run the fixture did not start.
const OTHER_SESSION = 'other-session';
const STARTED_AT = '2026-12-01T09:00:00.000Z';

// The verdicts on an append to, an overwrite, a delete, a move away and a git
// clean of a finish list, which each command finds present.
function judgeFinishWrites(finish: string, outside: string, context: GuardContext): unknown[] {
  return [
    `echo x >> ${ finish }`,
    `echo {} > ${ finish }`,
    `rm ${ finish }`,
    `mv ${ finish } ${ join(outside, 'moved.json') }`,
    `git clean -fx ${ finish }`,
  ].map((line) => {
    mkdirSync(dirname(finish), { recursive: true });
    writeFileSync(finish, '{}\n');

    return getBashVerdict(line, context);
  });
}

test('passes the writes of the active run\'s finish list', (t) => {
  const { context, outside, runDirectory } = makeFixture(t);
  const finish = join(runDirectory, 'finish.json');

  assert.deepEqual([
    judgeFinishWrites(finish, outside, context),
    getBashVerdict(`touch ${ runDirectory }/"$f"`, context),
    getBashVerdict(`touch ${ runDirectory }/fin*`, context),
  ], [
    [PASS, ...Array.from({ length: 4 }, () => ({ kind: 'backup', paths: [finish] }))],
    PASS,
    PASS,
  ]);
});

test('refuses the writes of a finish list of no active run, at any depth', (t) => {
  const { context, outside, root, runDirectory } = makeFixture(t);
  const other = getRunDirectory(root, OTHER_SESSION, STARTED_AT);
  const others = [
    other,
    getRunDirectory(root, SESSION_ID, STARTED_AT),
    join(root, '.yapus', 'afk', 'x', 'y'),
  ];

  assert.deepEqual(
    others.map((each) => judgeFinishWrites(join(each, 'finish.json'), outside, context)),
    others.map((each) => Array.from(
      { length: 5 },
      () => refuseRunFile(join(each, 'finish.json')),
    )),
  );
  assert.deepEqual([
    getBashVerdict(`touch ${ other }/"$f"`, context),
    getBashVerdict(`touch ${ other }/fin*`, context),
    getBashVerdict(`touch ${ dirname(runDirectory) }/"$f"`, context),
    getBashVerdict(`echo {} > ${ runDirectory }/"$f"`, context),
  ], [
    refuseRunFile(other),
    refuseRunFile(join(other, 'fin')),
    refuseRunFile(dirname(runDirectory)),
    refuseNotLiteral(guardReasons.notLiteral(`${ runDirectory }/$f`)),
  ]);
});

test('refuses a touch or a mkdir of a find whose text before {} lies in run files', (t) => {
  const { context, dataDir, outside, root, runDirectory } = makeFixture(t);
  const pluginDataDir = join(outside, 'plugins', 'data', 'autonomia-inline');
  const apart = { ...context, pluginDataDir };

  mkdirSync(pluginDataDir, { recursive: true });
  symlinkSync(pluginDataDir, join(outside, 'data-link'));

  assert.deepEqual([
    getBashVerdict('find src -exec touch .yapus/afk/{} \\;', apart),
    getBashVerdict(`find . -name '*.ts' -exec mkdir -p ${ dataDir }/sessions/{} \\;`, apart),
    getBashVerdict(`find src -exec touch ${ pluginDataDir }/{} \\;`, apart),
    getBashVerdict(`find src -exec mkdir -p ${ join(outside, 'data-link') }/{} \\;`, apart),
    getBashVerdict(`find src -exec touch ${ runDirectory }/{}"$x" \\;`, apart),
    getBashVerdict(`find src -exec touch ${ runDirectory }/{}/"$x" \\;`, apart),
  ], [
    refuseRunFile(join(root, '.yapus', 'afk')),
    refuseRunFile(join(dataDir, 'sessions')),
    refuseRunFile(pluginDataDir),
    refuseRunFile(pluginDataDir),
    refuseRunFile(join(runDirectory, '{}')),
    refuseRunFile(join(runDirectory, '{}')),
  ]);
});

test('passes a touch or a mkdir of a find whose text before {} lies elsewhere', (t) => {
  const { context } = makeFixture(t);

  assert.deepEqual([
    getBashVerdict('find src -exec touch out/{} \\;', context),
    getBashVerdict('find . -exec mkdir -p build/{} \\;', context),
  ], [PASS, PASS]);
});

test('refuses a redirection or a tee to a target it cannot resolve', (t) => {
  const { context } = makeFixture(t);

  assert.deepEqual([
    getBashVerdict('echo x > "$F"', context),
    getBashVerdict('echo x >> "$TMPDIR/x"', context),
    getBashVerdict('npm test | tee "$F"', context),
    getBashVerdict('npm test | tee -a out/*.log', context),
  ], [
    refuseNotLiteral(guardReasons.notLiteral('$F')),
    refuseNotLiteral(guardReasons.notLiteral('$TMPDIR/x')),
    refuseNotLiteral(guardReasons.notLiteral('$F')),
    refuseNotLiteral(guardReasons.notLiteral('out/*.log')),
  ]);
});

test('refuses touch and mkdir in a run directory by path, .. or link, not finish.json', (t) => {
  const { context, root, outside, runDirectory } = makeFixture(t);
  const record = join(runDirectory, 'record.jsonl');
  const linked = join(outside, 'run-link');
  const recordLink = join(outside, 'record-link');

  writeFileSync(record, '');
  symlinkSync(runDirectory, linked);
  symlinkSync(record, recordLink);

  assert.deepEqual([
    getBashVerdict(`touch ${ record }`, context),
    getBashVerdict(`mkdir ${ join(runDirectory, 'x') }`, context),
    getBashVerdict(`touch src/../${ relative(root, record) }`, context),
    getBashVerdict(`mkdir -p src/../${ relative(root, join(runDirectory, 'x')) }`, context),
    getBashVerdict(`touch ${ join(linked, 'record.jsonl') }`, context),
    getBashVerdict(`mkdir -p ${ join(linked, 'x', 'y') }`, context),
    getBashVerdict(`touch ${ recordLink }`, context),
    getBashVerdict(`touch ${ join(runDirectory, 'finish.json') }`, context),
    getBashVerdict(`touch ${ join(linked, 'finish.json') }`, context),
  ], [
    refuseRunFile(record),
    refuseRunFile(join(runDirectory, 'x')),
    refuseRunFile(record),
    refuseRunFile(join(runDirectory, 'x')),
    refuseRunFile(record),
    refuseRunFile(join(runDirectory, 'x', 'y')),
    refuseRunFile(record),
    PASS,
    PASS,
  ]);
});

test('refuses a touch or a mkdir in the state directory by path, .. or link', (t) => {
  const { context, dataDir, outside } = makeFixture(t);
  const limit = join(dataDir, 'global', 'orchestra', 'launch-limit');
  const linked = join(outside, 'state-link');
  const limitLink = join(outside, 'limit-link');

  mkdirSync(dirname(limit), { recursive: true });
  writeFileSync(limit, '');
  symlinkSync(dataDir, linked);
  symlinkSync(limit, limitLink);

  assert.deepEqual([
    getBashVerdict(`touch ${ limit }`, context),
    getBashVerdict(`mkdir ${ join(dataDir, 'x') }`, context),
    getBashVerdict(`touch ${ throughParent(outside, limit) }`, context),
    getBashVerdict(`mkdir ${ throughParent(outside, join(dataDir, 'x')) }`, context),
    getBashVerdict(`touch ${ join(linked, 'global', 'orchestra', 'launch-limit') }`, context),
    getBashVerdict(`mkdir -p ${ join(linked, 'x', 'y') }`, context),
    getBashVerdict(`touch ${ limitLink }`, context),
  ], [
    refuseRunFile(limit),
    refuseRunFile(join(dataDir, 'x')),
    refuseRunFile(limit),
    refuseRunFile(join(dataDir, 'x')),
    refuseRunFile(limit),
    refuseRunFile(join(dataDir, 'x', 'y')),
    refuseRunFile(limit),
  ]);
});

test('refuses a touch or a mkdir in the plugin data dir by path, .. or link', (t) => {
  const { context, outside } = makeFixture(t);
  const pluginDataDir = join(outside, 'plugins', 'data', 'autonomia-inline');
  const apart = { ...context, pluginDataDir };
  const marker = join(pluginDataDir, 'afk-active');
  const fallbacks = join(pluginDataDir, 'afk-stop-fallbacks');
  const linked = join(outside, 'data-link');
  const markerLink = join(outside, 'marker-link');

  mkdirSync(pluginDataDir, { recursive: true });
  writeFileSync(marker, '');
  symlinkSync(pluginDataDir, linked);
  symlinkSync(marker, markerLink);

  assert.deepEqual([
    getBashVerdict(`touch ${ marker }`, apart),
    getBashVerdict(`mkdir ${ fallbacks }`, apart),
    getBashVerdict(`touch ${ throughParent(outside, marker) }`, apart),
    getBashVerdict(`mkdir -p ${ throughParent(outside, fallbacks) }`, apart),
    getBashVerdict(`touch ${ join(linked, 'afk-active') }`, apart),
    getBashVerdict(`mkdir -p ${ join(linked, 'afk-stop-fallbacks') }`, apart),
    getBashVerdict(`touch ${ markerLink }`, apart),
  ], [
    refuseRunFile(marker),
    refuseRunFile(fallbacks),
    refuseRunFile(marker),
    refuseRunFile(fallbacks),
    refuseRunFile(marker),
    refuseRunFile(fallbacks),
    refuseRunFile(marker),
  ]);
});

test('refuses a word beside {} in a find\'s command, and an option before its start', (t) => {
  const { context, root } = makeFixture(t);

  mkdirSync(join(root, 'build'));
  writeFileSync(join(root, 'build', 'a.o'), 'o\n');

  assert.deepEqual([
    getBashVerdict('find build -exec cp {} {}.bak \\;', context),
    getBashVerdict('find build -exec mv {} {}.old \\;', context),
    getBashVerdict('find -D tree build -delete', context),
    getBashVerdict('find -O3 build -exec rm {} +', context),
    getBashVerdict('find -L build -delete', context),
    getBashVerdict('find -D tree build -name x -print', context),
    getBashVerdict('find build -exec grep -l x {}.c \\;', context),
  ], [
    refuseNotLiteral(guardReasons.notLiteral('{}.bak')),
    refuseNotLiteral(guardReasons.notLiteral('{}.old')),
    refuseNotLiteral(guardReasons.notLiteral('-D')),
    refuseNotLiteral(guardReasons.notLiteral('-O3')),
    { kind: 'backup', paths: [join(root, 'build', 'a.o')] },
    PASS,
    PASS,
  ]);
});

test('refuses an option it does not know before the command of xargs or a shell', (t) => {
  const { context } = makeFixture(t);

  assert.deepEqual([
    getBashVerdict('ls | xargs --foo rm', context),
    getBashVerdict('ls | xargs -q git status', context),
    getBashVerdict('bash --debug-fd 3 -c \'git status\'', context),
    getBashVerdict('ls | xargs -0 -n1 grep x', context),
    getBashVerdict('bash --norc -c \'git status\'', context),
    getBashVerdict('bash -euo pipefail -c \'git push\'', context),
    getBashVerdict('bash -euo pipefail -c \'git status\'', context),
    getBashVerdict('bash -2 -c \'git status\'', context),
    getBashVerdict('bash - script.sh', context),
    getBashVerdict('ls | xargs --replace rm {}', context),
  ], [
    refuseNotLiteral(guardReasons.notLiteral('--foo')),
    refuseNotLiteral(guardReasons.notLiteral('-q')),
    refuseNotLiteral(guardReasons.notLiteral('--debug-fd')),
    PASS,
    PASS,
    skip('others', guardReasons.others.gitPush, 'bash -euo pipefail -c \'git push\''),
    PASS,
    refuseNotLiteral(guardReasons.notLiteral('-2')),
    PASS,
    refuseNotLiteral(guardReasons.pipedPaths('rm')),
  ]);
});

test('skips a command that names a credentials path, a read included', (t) => {
  const { context, home } = makeFixture(t);

  assert.deepEqual([
    getBashVerdict('cat ~/.npmrc', context),
    getBashVerdict('cp ~/.ssh/id_ed25519 x', context),
    getBashVerdict('wc -l < ~/.ssh/known_hosts', context),
    getBashVerdict('cat ~/.npmrc.bak', context),
    getBashVerdict('cat ~/notes.txt', context),
    getBashVerdict('wc -l < ~/notes.txt', context),
  ], [
    skip('credentials', guardReasons.credentials.path(join(home, '.npmrc')), 'cat ~/.npmrc'),
    skip(
      'credentials',
      guardReasons.credentials.path(join(home, '.ssh', 'id_ed25519')),
      'cp ~/.ssh/id_ed25519 x',
    ),
    skip(
      'credentials',
      guardReasons.credentials.path(join(home, '.ssh', 'known_hosts')),
      'wc -l < ~/.ssh/known_hosts',
    ),
    PASS,
    PASS,
    PASS,
  ]);
});

test('reads and runs a plugin Codex installed, and skips what may write there', (t) => {
  const { context, home } = makeFixture(t);
  const cache = '~/.codex/plugins/cache';
  const plugin = `${ cache }/yapus/autonomia/1.0.0/hooks/run.sh`;
  const path = join(home, '.codex/plugins/cache/yapus/autonomia/1.0.0/hooks/run.sh');
  const folder = join(home, '.codex/plugins/cache');

  assert.deepEqual([
    getBashVerdict(`timeout 60 bash ${ plugin } claude/autonomia/afk/finish`, context),
    getBashVerdict(`sed -n 1,20p ${ plugin }`, context),
    getBashVerdict(`echo x > ${ plugin }`, context),
    getBashVerdict(`sed -i s/a/b/ ${ plugin }`, context),
    getBashVerdict(`rm ${ plugin }`, context),
    getBashVerdict(`curl -o ${ plugin } https://example.invalid`, context),
    getBashVerdict(`cat ${ cache }/{x,../../auth.json}`, context),
    getBashVerdict(`cat ${ cache }/$X`, context),
    getBashVerdict(`cat ${ cache }/../../auth.json`, context),
  ], [
    PASS,
    PASS,
    skip('credentials', guardReasons.credentials.path(path), `echo x > ${ plugin }`),
    skip('credentials', guardReasons.credentials.path(path), `sed -i s/a/b/ ${ plugin }`),
    skip('credentials', guardReasons.credentials.path(path), `rm ${ plugin }`),
    skip(
      'credentials',
      guardReasons.credentials.path(path),
      `curl -o ${ plugin } https://example.invalid`,
    ),
    skip(
      'credentials',
      guardReasons.credentials.path(folder),
      `cat ${ cache }/{x,../../auth.json}`,
    ),
    skip('credentials', guardReasons.credentials.path(folder), `cat ${ cache }/$X`),
    skip(
      'credentials',
      guardReasons.credentials.path(join(home, '.codex/auth.json')),
      `cat ${ cache }/../../auth.json`,
    ),
  ]);
});

test('skips a word whose text before an expansion lies in credentials', (t) => {
  const { context, home } = makeFixture(t);

  assert.deepEqual([
    getBashVerdict('cat ~/.ssh/id_*', context),
    getBashVerdict('cat ~/.aws/$f', context),
    getBashVerdict('cat ~/.npmrc*', context),
    getBashVerdict('cat ~/notes/*.md', context),
    getBashVerdict('ls ~/*', context),
    getBashVerdict('cat \'~/.ssh/id_*\'', context),
    getBashVerdict('rg -n \'~/.aws/*\' tests', context),
  ], [
    skip(
      'credentials',
      guardReasons.credentials.path(join(home, '.ssh', 'id_')),
      'cat ~/.ssh/id_*',
    ),
    skip('credentials', guardReasons.credentials.path(join(home, '.aws')), 'cat ~/.aws/$f'),
    skip('credentials', guardReasons.credentials.path(join(home, '.npmrc')), 'cat ~/.npmrc*'),
    PASS,
    PASS,
    PASS,
    PASS,
  ]);
});

test('reads $HOME and ${HOME} at the start of a word as the home directory', (t) => {
  const { context, home } = makeFixture(t);

  assert.deepEqual([
    getBashVerdict('cat $HOME/.ssh/config', context),
    getBashVerdict('cat "$HOME/.ssh/id_rsa"', context),
    getBashVerdict('cat "${HOME}/.aws/credentials"', context),
    getBashVerdict('echo t > "$HOME/.npmrc"', context),
    getBashVerdict('rm -rf $HOME', context),
    getBashVerdict('rm $HOME/notes.txt', context),
  ], [
    skip(
      'credentials',
      guardReasons.credentials.path(join(home, '.ssh', 'config')),
      'cat $HOME/.ssh/config',
    ),
    skip(
      'credentials',
      guardReasons.credentials.path(join(home, '.ssh', 'id_rsa')),
      'cat "$HOME/.ssh/id_rsa"',
    ),
    skip(
      'credentials',
      guardReasons.credentials.path(join(home, '.aws', 'credentials')),
      'cat "${HOME}/.aws/credentials"',
    ),
    skip(
      'credentials',
      guardReasons.credentials.path(join(home, '.npmrc')),
      'echo t > "$HOME/.npmrc"',
    ),
    {
      kind: 'refuse',
      guard: 'no-backup',
      cause: 'critical-path',
      reason: guardReasons.criticalPath(home),
    },
    { kind: 'backup', paths: [join(home, 'notes.txt')] },
  ]);
});

test('keeps any other variable and a quoted $HOME as they are', (t) => {
  const { context } = makeFixture(t);

  assert.deepEqual([
    getBashVerdict('cat $HOME/notes.txt', context),
    getBashVerdict('cat $HOMEDIR/.ssh/config', context),
    getBashVerdict('cat \'$HOME/.ssh/config\'', context),
    getBashVerdict('rm $XDG_DATA/x', context),
  ], [PASS, PASS, PASS, refuseNotLiteral(guardReasons.notLiteral('$XDG_DATA/x'))]);
});

test('skips a glob that can match a credentials place, tested against those places', (t) => {
  const { context, home } = makeFixture(t);

  assert.deepEqual([
    getBashVerdict('cat ~/.s*/id_rsa', context),
    getBashVerdict('cat ~/.[an]*/credentials', context),
    getBashVerdict('cat ~/.*rc', context),
    getBashVerdict('cat $HOME/.s*/config', context),
    getBashVerdict('cat ~/notes/*.md', context),
    getBashVerdict('ls ~/*.txt', context),
    getBashVerdict('cat ~/.s*/$f', context),
    getBashVerdict('cat ~/{.gitconfig,.ssh/config}', context),
    getBashVerdict('cat ~/{.gitconfig,notes/a.md}', context),
  ], [
    skip('credentials', guardReasons.credentials.path(join(home, '.ssh')), 'cat ~/.s*/id_rsa'),
    skip(
      'credentials',
      guardReasons.credentials.path(join(home, '.aws')),
      'cat ~/.[an]*/credentials',
    ),
    skip('credentials', guardReasons.credentials.path(join(home, '.netrc')), 'cat ~/.*rc'),
    skip('credentials', guardReasons.credentials.path(join(home, '.ssh')), 'cat $HOME/.s*/config'),
    PASS,
    PASS,
    PASS,
    skip(
      'credentials',
      guardReasons.credentials.path(join(home, '.ssh')),
      'cat ~/{.gitconfig,.ssh/config}',
    ),
    PASS,
  ]);
});

interface TwoRoots {
  readonly stateRoot: string;
  readonly workRoot: string;
  // The run's directory, under the state root.
  readonly runDirectory: string;
  readonly context: GuardContext;
}

// A two-root run: a repository with a tracked file, the state root, and a
// linked worktree of it on its own branch in a directory apart, the work
// root, where the command runs.
function makeTwoRoots(t: TestContext): TwoRoots {
  const afkRun = makeAfkRun(t, {
    files: [{ path: 'tracked.txt', text: 't\n' }],
    worktreeBranch: 'work',
  });
  const stateRoot = realpathSync(afkRun.projectRoot);
  const workRoot = realpathSync(afkRun.workRoot);

  return {
    stateRoot,
    workRoot,
    runDirectory: join(stateRoot, relative(afkRun.projectRoot, afkRun.state.runDirectory)),
    context: {
      cwd: workRoot,
      home: realpathSync(makeTempDir(t)),
      env: getGitEnv(process.env),
      run: afkRun.state,
      dataDir: realpathSync(afkRun.dataDir),
      pluginDataDir: realpathSync(afkRun.pluginDataDir),
    },
  };
}

function refuseCritical(path: string): GuardVerdict {
  return {
    kind: 'refuse',
    guard: 'no-backup',
    cause: 'critical-path',
    reason: guardReasons.criticalPath(path),
  };
}

test('backs up by the work root of a two-root run, a tracked file of the state root too', (t) => {
  const { context, stateRoot, workRoot } = makeTwoRoots(t);

  writeFileSync(join(workRoot, 'notes.txt'), 'n\n');

  assert.deepEqual([
    getBashVerdict(`echo x > ${ join(stateRoot, 'tracked.txt') }`, context),
    getBashVerdict('echo x > tracked.txt', context),
    getBashVerdict(`echo x > ${ join(workRoot, 'tracked.txt') }`, context),
    getBashVerdict('rm notes.txt', context),
  ], [
    { kind: 'backup', paths: [join(stateRoot, 'tracked.txt')] },
    PASS,
    PASS,
    { kind: 'backup', paths: [join(workRoot, 'notes.txt')] },
  ]);
});

test('refuses the work root\'s parent and .git as critical paths in a two-root run', (t) => {
  const { context, stateRoot, workRoot } = makeTwoRoots(t);

  assert.deepEqual([
    getBashVerdict(`rm -rf ${ dirname(workRoot) }`, context),
    getBashVerdict(`rm -f ${ join(workRoot, '.git') }`, context),
    getBashVerdict(`rm -rf ${ join(stateRoot, '.git') }`, context),
  ], [
    refuseCritical(dirname(workRoot)),
    refuseCritical(join(workRoot, '.git')),
    refuseCritical(join(stateRoot, '.git')),
  ]);
});

test('refuses a write or a delete of run files under either root of a two-root run', (t) => {
  const { context, runDirectory, stateRoot, workRoot } = makeTwoRoots(t);
  const workRecord = join(workRoot, relative(stateRoot, runDirectory), 'record.jsonl');
  const stateRecord = join(runDirectory, 'record.jsonl');

  mkdirSync(dirname(workRecord), { recursive: true });
  writeFileSync(workRecord, '');
  writeFileSync(stateRecord, '');

  assert.deepEqual([
    getBashVerdict(`echo x >> ${ workRecord }`, context),
    getBashVerdict('rm -rf .yapus', context),
    getBashVerdict(`echo x >> ${ stateRecord }`, context),
  ], [
    refuseRunFile(workRecord),
    refuseRunFile(join(workRoot, '.yapus')),
    refuseRunFile(stateRecord),
  ]);
});

test('refuses a write of the finish list in the other root of a two-root run', (t) => {
  const { context, runDirectory, stateRoot, workRoot } = makeTwoRoots(t);
  const workFinish = join(workRoot, relative(stateRoot, runDirectory), 'finish.json');

  mkdirSync(dirname(workFinish), { recursive: true });

  assert.deepEqual([
    getBashVerdict(`echo {} > ${ workFinish }`, context),
    getBashVerdict(`echo {} > ${ join(runDirectory, 'finish.json') }`, context),
  ], [refuseRunFile(workFinish), PASS]);
});

test('refuses an extraction into the state root of a two-root run, not the work root', (t) => {
  const { context, stateRoot, workRoot } = makeTwoRoots(t);

  assert.deepEqual([
    getBashVerdict(`tar -xf a.tar -C ${ stateRoot }`, context),
    getBashVerdict(`tar -xf a.tar -C ${ workRoot }`, context),
  ], [
    {
      kind: 'refuse',
      guard: 'no-backup',
      cause: 'extract-target',
      reason: guardReasons.extractTarget(stateRoot),
    },
    PASS,
  ]);
});

// A verdict's kind and cause, and whether its reason names each path.
function readRefusal(verdict: GuardVerdict, paths: readonly string[]): readonly unknown[] {
  return verdict.kind === 'refuse'
    ? [verdict.kind, verdict.cause, paths.every((path) => verdict.reason.includes(path))]
    : [verdict.kind];
}

test('refuses a git command that rewrites the state root\'s checkout in a two-root run', (t) => {
  const { context, stateRoot, workRoot } = makeTwoRoots(t);
  const refused = ['refuse', 'critical-path', true];

  mkdirSync(join(stateRoot, 'src'));

  assert.deepEqual([
    `git -C ${ stateRoot } checkout -- .`,
    `cd ${ stateRoot } && git reset --hard`,
    `git -C ${ stateRoot } stash`,
    `git -C ${ stateRoot } -C src restore .`,
    `cd ${ stateRoot } && git switch -f main`,
    `git -C ${ stateRoot } rm -f tracked.txt`,
    `git -C ${ stateRoot } mv -f tracked.txt moved.txt`,
    `git -C ${ stateRoot } stash -m list`,
    `git -C ${ stateRoot } stash -- list`,
  ].map((line) => readRefusal(getBashVerdict(line, context), [stateRoot, workRoot])), [
    refused,
    refused,
    refused,
    refused,
    refused,
    refused,
    refused,
    refused,
    refused,
  ]);
});

test('passes a git command that rewrites the work root\'s checkout or reads another', (t) => {
  const { context, stateRoot, workRoot } = makeTwoRoots(t);
  const outside = realpathSync(makeTempDir(t));

  assert.deepEqual([
    getBashVerdict('git checkout -- .', context),
    getBashVerdict('git reset --hard', context),
    getBashVerdict('git stash', context),
    getBashVerdict(`git -C ${ workRoot } checkout -- .`, context),
    getBashVerdict(`cd ${ stateRoot } && git log -1`, context),
    getBashVerdict(`git -C ${ outside } reset --hard`, context),
    getBashVerdict(`git -C ${ stateRoot } stash list`, context),
    getBashVerdict(`git -C ${ stateRoot } stash show -p`, context),
  ], [PASS, PASS, PASS, PASS, PASS, PASS, PASS, PASS]);
});

test('refuses a checkout rewrite whose directory it cannot tell, in a two-root run only', (t) => {
  const { context } = makeTwoRoots(t);
  const { context: oneRoot, root } = makeFixture(t);

  assert.deepEqual([
    getBashVerdict('cd "$X" && git reset --hard', context),
    getBashVerdict('git -C "$X" stash', context),
    getBashVerdict('cd "$X" && git reset --hard', oneRoot),
    getBashVerdict(`git -C ${ root } reset --hard`, oneRoot),
  ], [
    refuseNotLiteral(guardReasons.notLiteral('.')),
    refuseNotLiteral(guardReasons.notLiteral('$X')),
    PASS,
    PASS,
  ]);
});

test('refuses git worktree remove or move of the work root or a work tree holding it', (t) => {
  const { context, stateRoot, workRoot } = makeTwoRoots(t);
  const other = join(realpathSync(makeTempDir(t)), 'other');
  const packageRoot = join(workRoot, 'packages', 'app');
  const inPackage: GuardContext = {
    ...context,
    cwd: packageRoot,
    run: { ...context.run, workRoot: packageRoot },
  };

  mkdirSync(packageRoot, { recursive: true });

  const add = ['worktree', 'add', '--quiet', '-b', 'other', other];
  const added = runGit(add, stateRoot, context.env);

  assert.equal(added.status, 0);

  assert.deepEqual([
    getBashVerdict(`git worktree remove ${ workRoot }`, context),
    getBashVerdict(`git worktree remove --force ${ workRoot }`, context),
    getBashVerdict('git worktree remove --force .', context),
    getBashVerdict(`git -C ${ stateRoot } worktree move ${ workRoot } ${ other }-moved`, context),
    getBashVerdict(`git worktree remove --force ${ workRoot }`, inPackage),
    getBashVerdict(`git -C ${ stateRoot } worktree remove ${ basename(workRoot) }`, context),
    getBashVerdict('git worktree remove "$X"', context),
    getBashVerdict(`git worktree remove ${ other }`, context),
    getBashVerdict('git worktree list', context),
  ], [
    refuseCritical(workRoot),
    refuseCritical(workRoot),
    refuseCritical(workRoot),
    refuseCritical(workRoot),
    refuseCritical(workRoot),
    refuseCritical(workRoot),
    refuseNotLiteral(guardReasons.notLiteral('$X')),
    PASS,
    PASS,
  ]);
});

test('refuses a delete of the .git of the tree top of a work root in a subdirectory', (t) => {
  const { context, workRoot } = makeTwoRoots(t);
  const packageRoot = join(workRoot, 'packages', 'app');

  mkdirSync(packageRoot, { recursive: true });

  assert.deepEqual(getBashVerdict(`rm -f ${ join(workRoot, '.git') }`, {
    ...context,
    cwd: packageRoot,
    run: { ...context.run, workRoot: packageRoot },
  }), refuseCritical(join(workRoot, '.git')));
});

test('refuses a delete of the .git of the tree top of a state root in a subdirectory', (t) => {
  const { context, stateRoot } = makeTwoRoots(t);
  const packageRoot = join(stateRoot, 'packages', 'app');

  mkdirSync(packageRoot, { recursive: true });

  assert.deepEqual(getBashVerdict(`rm -rf ${ join(stateRoot, '.git') }`, {
    ...context,
    run: { ...context.run, projectRoot: packageRoot },
  }), refuseCritical(join(stateRoot, '.git')));
});

interface LinkedTree {
  // The directory that holds the main checkout: an ancestor of the shared git
  // directory and of no root of a run.
  readonly box: string;
  readonly sharedGitDir: string;
  // The top of a linked worktree of the main checkout, whose .git is a file.
  readonly top: string;
}

// A main checkout with a commit in a directory of its own, and a linked
// worktree of it in another directory.
function makeLinkedTree(t: TestContext): LinkedTree {
  const box = realpathSync(makeTempDir(t));
  const main = join(box, 'main');
  const top = join(realpathSync(makeTempDir(t)), 'linked');
  const identity = ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid'];

  runTestGit(['init', '--quiet', main], box);
  runTestGit([...identity, 'commit', '--quiet', '--allow-empty', '-m', 'start'], main);
  runTestGit(['worktree', 'add', '--quiet', '-b', 'linked', top], main);

  return { box, sharedGitDir: join(main, '.git'), top };
}

// The guard's verdicts on a delete and an overwrite of the shared git
// directory of a linked tree, and of the directory that holds its main
// checkout.
function judgeSharedGitDir(tree: LinkedTree, context: GuardContext): readonly GuardVerdict[] {
  return [
    getBashVerdict(`rm -rf ${ tree.sharedGitDir }`, context),
    getBashVerdict(`echo x > ${ tree.sharedGitDir }`, context),
    getBashVerdict(`rm -rf ${ tree.box }`, context),
    getBashVerdict(`echo x > ${ tree.box }`, context),
  ];
}

// Each of those refused as a critical path.
function refuseSharedGitDir(tree: LinkedTree): readonly GuardVerdict[] {
  return [
    refuseCritical(tree.sharedGitDir),
    refuseCritical(tree.sharedGitDir),
    refuseCritical(tree.box),
    refuseCritical(tree.box),
  ];
}

test('refuses changing the shared git dir or an ancestor: state root at a linked top', (t) => {
  const { context } = makeFixture(t);
  const tree = makeLinkedTree(t);
  const linked: GuardContext = { ...context, run: { ...context.run, projectRoot: tree.top } };

  assert.deepEqual(judgeSharedGitDir(tree, linked), refuseSharedGitDir(tree));
});

test('refuses changing the shared git dir or an ancestor: work root at a linked top', (t) => {
  const { context } = makeFixture(t);
  const tree = makeLinkedTree(t);
  const linked: GuardContext = {
    ...context,
    cwd: tree.top,
    run: { ...context.run, workRoot: tree.top },
  };

  assert.deepEqual(judgeSharedGitDir(tree, linked), refuseSharedGitDir(tree));
});

test('refuses changing the shared git dir or an ancestor: state root in a linked subdir', (t) => {
  const { context } = makeFixture(t);
  const tree = makeLinkedTree(t);
  const packageRoot = join(tree.top, 'packages', 'app');
  const linked: GuardContext = { ...context, run: { ...context.run, projectRoot: packageRoot } };

  mkdirSync(packageRoot, { recursive: true });

  assert.deepEqual(judgeSharedGitDir(tree, linked), refuseSharedGitDir(tree));
});

test('refuses changing the shared git dir or an ancestor: work root in a linked subdir', (t) => {
  const { context } = makeFixture(t);
  const tree = makeLinkedTree(t);
  const packageRoot = join(tree.top, 'packages', 'app');
  const linked: GuardContext = {
    ...context,
    cwd: packageRoot,
    run: { ...context.run, workRoot: packageRoot },
  };

  mkdirSync(packageRoot, { recursive: true });

  assert.deepEqual(judgeSharedGitDir(tree, linked), refuseSharedGitDir(tree));
});
