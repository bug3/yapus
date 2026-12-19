import assert from 'node:assert/strict';
import {
  mkdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { type TestContext, test } from 'node:test';
import type {
  GuardVerdict,
} from '../../../../../../../hooks/claude/autonomia/afk/guard/bash/get-bash-verdict.ts';
import {
  guardReasons,
} from '../../../../../../../hooks/claude/autonomia/afk/guard/bash/guard-reasons.ts';
import {
  getToolVerdict,
  type ToolContext,
} from '../../../../../../../hooks/claude/autonomia/afk/guard/tools/get-tool-verdict.ts';
import {
  toolReasons,
} from '../../../../../../../hooks/claude/autonomia/afk/guard/tools/tool-reasons.ts';
import {
  getRunDirectory,
} from '../../../../../../../hooks/shared/afk/get-run-directory.ts';
import { makeTempDir } from '../../../../../../helpers/make-temp-dir.ts';
import { getGitEnv } from '../../../../../../helpers/run-git.ts';
import { makeAfkRun } from '../../../../shared/afk/helpers/make-afk-run.ts';

interface Fixture {
  readonly root: string;
  readonly home: string;
  readonly outside: string;
  readonly runDirectory: string;
  readonly dataDir: string;
  readonly context: ToolContext;
}

const PASS: GuardVerdict = { kind: 'pass' };

// A run's repository with a tracked, an untracked and an ignored file, a home
// directory with a directory of credentials, and a directory outside both,
// on a platform whose file systems tell case apart unless one is named.
function makeFixture(t: TestContext, platform: NodeJS.Platform = 'linux'): Fixture {
  const afkRun = makeAfkRun(t, {
    files: [
      { path: 'tracked.txt', text: 't\n' },
      { path: '.gitignore', text: '*.log\n' },
    ],
  });
  const root = realpathSync(afkRun.projectRoot);
  const home = realpathSync(makeTempDir(t));
  const outside = realpathSync(makeTempDir(t));
  const dataDir = realpathSync(afkRun.dataDir);

  writeFileSync(join(root, 'untracked.txt'), 'u\n');
  writeFileSync(join(root, 'ignored.log'), 'i\n');
  writeFileSync(join(root, 'notebook.ipynb'), '{}\n');
  writeFileSync(join(outside, 'a.txt'), 'a\n');
  mkdirSync(join(home, '.ssh'));
  writeFileSync(join(home, '.ssh', 'config'), 'Host x\n');

  return {
    root,
    home,
    outside,
    runDirectory: realpathSync(afkRun.state.runDirectory),
    dataDir,
    context: {
      cwd: root,
      home,
      env: getGitEnv(process.env),
      dataDir,
      pluginDataDir: realpathSync(afkRun.pluginDataDir),
      platform,
      run: afkRun.state,
    },
  };
}

test('backs up an untracked file before a Write over it', (t) => {
  const { context, root } = makeFixture(t);
  const path = join(root, 'untracked.txt');

  assert.deepEqual(
    getToolVerdict('Write', { file_path: path, content: 'x' }, context),
    { kind: 'backup', paths: [path] },
  );
});

test('backs up an ignored file before an Edit of it', (t) => {
  const { context, root } = makeFixture(t);
  const path = join(root, 'ignored.log');

  assert.deepEqual(
    getToolVerdict('Edit', { file_path: path, old_string: 'i', new_string: 'j' }, context),
    { kind: 'backup', paths: [path] },
  );
});

test('backs up a file outside the project before a Write over it', (t) => {
  const { context, outside } = makeFixture(t);
  const path = join(outside, 'a.txt');

  assert.deepEqual(
    getToolVerdict('Write', { file_path: path, content: 'x' }, context),
    { kind: 'backup', paths: [path] },
  );
});

test('backs up an untracked notebook before a NotebookEdit of it', (t) => {
  const { context, root } = makeFixture(t);
  const path = join(root, 'notebook.ipynb');

  assert.deepEqual(
    getToolVerdict('NotebookEdit', { notebook_path: path, new_source: 'x' }, context),
    { kind: 'backup', paths: [path] },
  );
});

test('backs up the file a link points at before a Write through the link', (t) => {
  const { context, root, outside } = makeFixture(t);

  symlinkSync(join(outside, 'a.txt'), join(root, 'link.txt'));

  assert.deepEqual(
    getToolVerdict('Write', { file_path: join(root, 'link.txt'), content: 'x' }, context),
    { kind: 'backup', paths: [join(outside, 'a.txt')] },
  );
});

test('reads a relative path from the directory the call runs in', (t) => {
  const { context, root } = makeFixture(t);

  assert.deepEqual(
    getToolVerdict('Write', { file_path: 'untracked.txt', content: 'x' }, context),
    { kind: 'backup', paths: [join(root, 'untracked.txt')] },
  );
});

test('passes a Write over a tracked file inside the project', (t) => {
  const { context, root } = makeFixture(t);

  assert.deepEqual(
    getToolVerdict('Write', { file_path: join(root, 'tracked.txt'), content: 'x' }, context),
    PASS,
  );
});

test('passes a Write of a new file', (t) => {
  const { context, outside } = makeFixture(t);

  assert.deepEqual(
    getToolVerdict('Write', { file_path: join(outside, 'new.txt'), content: 'x' }, context),
    PASS,
  );
});

test('refuses a Write through a link into ~/.ssh that leads to nothing', (t) => {
  const { context, root, home } = makeFixture(t);
  const link = join(root, 'keys');

  symlinkSync(join(home, '.ssh', 'authorized_keys'), link);

  assert.deepEqual(getToolVerdict('Write', { file_path: link, content: 'x' }, context), {
    kind: 'refuse',
    guard: 'no-backup',
    cause: 'not-literal',
    reason: guardReasons.danglingLink(link),
  });
});

test('skips a Write under ~/.ssh as credentials with the path as written', (t) => {
  const { context, home } = makeFixture(t);

  assert.deepEqual(
    getToolVerdict('Write', { file_path: '~/.ssh/config', content: 'secret' }, context),
    {
      kind: 'skip',
      guard: 'credentials',
      reason: guardReasons.skip(guardReasons.credentials.path(join(home, '.ssh', 'config'))),
      command: 'Write ~/.ssh/config',
    },
  );
});

test('skips an Edit through a link into ~/.ssh as credentials', (t) => {
  const { context, home, root } = makeFixture(t);
  const link = join(root, 'ssh-config');

  symlinkSync(join(home, '.ssh', 'config'), link);

  assert.deepEqual(
    getToolVerdict('Edit', { file_path: link, old_string: 'x', new_string: 'y' }, context),
    {
      kind: 'skip',
      guard: 'credentials',
      reason: guardReasons.skip(guardReasons.credentials.path(join(home, '.ssh', 'config'))),
      command: `Edit ${ link }`,
    },
  );
});

test('skips an MCP tool that writes as others with its name and input', (t) => {
  const { context } = makeFixture(t);

  assert.deepEqual(
    getToolVerdict('mcp__tracker__create_issue', { title: 'Bug' }, context),
    {
      kind: 'skip',
      guard: 'others',
      reason: guardReasons.skip(toolReasons.mcp.others),
      command: 'mcp__tracker__create_issue {"title":"Bug"}',
    },
  );
});

test('skips an MCP purchase as money with its name and input', (t) => {
  const { context } = makeFixture(t);

  assert.deepEqual(
    getToolVerdict('mcp__shop__purchase_item', { id: 7 }, context),
    {
      kind: 'skip',
      guard: 'money',
      reason: guardReasons.skip(toolReasons.mcp.money),
      command: 'mcp__shop__purchase_item {"id":7}',
    },
  );
});

test('passes an MCP tool that lists', (t) => {
  const { context } = makeFixture(t);

  assert.deepEqual(getToolVerdict('mcp__shop__list_items', {}, context), PASS);
});

test('judges a Bash command by the Bash guard', (t) => {
  const { context } = makeFixture(t);

  assert.deepEqual(getToolVerdict('Bash', { command: 'git push' }, context), {
    kind: 'skip',
    guard: 'others',
    reason: guardReasons.skip(guardReasons.others.gitPush),
    command: 'git push',
  });
});

test('passes a Read of a file in the project', (t) => {
  const { context, root } = makeFixture(t);

  assert.deepEqual(
    getToolVerdict('Read', { file_path: join(root, 'untracked.txt') }, context),
    PASS,
  );
});

test('skips a Read of ~/.ssh/config as credentials with the path as written', (t) => {
  const { context, home } = makeFixture(t);

  assert.deepEqual(getToolVerdict('Read', { file_path: '~/.ssh/config' }, context), {
    kind: 'skip',
    guard: 'credentials',
    reason: guardReasons.skip(guardReasons.credentials.path(join(home, '.ssh', 'config'))),
    command: 'Read ~/.ssh/config',
  });
});

test('skips a Read of ~/.SSH/config as credentials where case is ignored', (t) => {
  const { context, home } = makeFixture(t, 'darwin');
  const verdict = getToolVerdict('Read', { file_path: '~/.SSH/config' }, context);
  const path = join(home, '.SSH', 'config');

  assert.ok(verdict.kind === 'skip');
  assert.deepEqual({ ...verdict, reason: verdict.reason.toLowerCase() }, {
    kind: 'skip',
    guard: 'credentials',
    reason: guardReasons.skip(guardReasons.credentials.path(path)).toLowerCase(),
    command: 'Read ~/.SSH/config',
  });
});

test('skips a Grep in ~/.ssh as credentials with the path as written', (t) => {
  const { context, home } = makeFixture(t);

  assert.deepEqual(getToolVerdict('Grep', { pattern: 'Host', path: '~/.ssh' }, context), {
    kind: 'skip',
    guard: 'credentials',
    reason: guardReasons.skip(guardReasons.credentials.path(join(home, '.ssh'))),
    command: 'Grep ~/.ssh',
  });
});

test('passes a Grep in the project', (t) => {
  const { context, root } = makeFixture(t);

  assert.deepEqual(getToolVerdict('Grep', { pattern: 'x', path: root }, context), PASS);
});

test('skips a Grep rooted at the home directory as credentials', (t) => {
  const { context, home } = makeFixture(t);

  assert.deepEqual(getToolVerdict('Grep', { pattern: 'x', path: '~' }, context), {
    kind: 'skip',
    guard: 'credentials',
    reason: guardReasons.skip(guardReasons.credentials.path(home)),
    command: 'Grep ~',
  });
});

test('skips a Grep rooted above the home directory as credentials', (t) => {
  const { context, home } = makeFixture(t);
  const above = dirname(home);

  assert.deepEqual(getToolVerdict('Grep', { pattern: 'x', path: above }, context), {
    kind: 'skip',
    guard: 'credentials',
    reason: guardReasons.skip(guardReasons.credentials.path(above)),
    command: `Grep ${ above }`,
  });
});

test('skips a Grep rooted at the root of the file system as credentials', (t) => {
  const { context } = makeFixture(t);

  assert.deepEqual(getToolVerdict('Grep', { pattern: 'x', path: '/' }, context), {
    kind: 'skip',
    guard: 'credentials',
    reason: guardReasons.skip(guardReasons.credentials.path('/')),
    command: 'Grep /',
  });
});

test('skips a Grep rooted at a folder that holds a linked place of credentials', (t) => {
  const { context, home } = makeFixture(t);
  const dotfiles = join(home, 'dotfiles');

  mkdirSync(join(dotfiles, 'ssh', '.ssh'), { recursive: true });
  rmSync(join(home, '.ssh'), { recursive: true });
  symlinkSync(join(dotfiles, 'ssh', '.ssh'), join(home, '.ssh'));

  assert.deepEqual(getToolVerdict('Grep', { pattern: 'x', path: '~/dotfiles' }, context), {
    kind: 'skip',
    guard: 'credentials',
    reason: guardReasons.skip(guardReasons.credentials.path(dotfiles)),
    command: 'Grep ~/dotfiles',
  });
});

test('passes a Grep rooted at a folder of dotfiles that holds no place', (t) => {
  const { context, home } = makeFixture(t);

  mkdirSync(join(home, 'dotfiles', 'zsh'), { recursive: true });

  assert.deepEqual(getToolVerdict('Grep', { pattern: 'x', path: '~/dotfiles' }, context), PASS);
});

test('passes a Grep rooted in a folder of notes under the home directory', (t) => {
  const { context, home } = makeFixture(t);

  mkdirSync(join(home, 'notes'));
  writeFileSync(join(home, 'notes', 'a.md'), 'a\n');

  assert.deepEqual(getToolVerdict('Grep', { pattern: 'x', path: '~/notes' }, context), PASS);
});

test('skips a Grep with no path in the home directory as credentials', (t) => {
  const { context, home } = makeFixture(t);

  assert.deepEqual(getToolVerdict('Grep', { pattern: 'x' }, { ...context, cwd: home }), {
    kind: 'skip',
    guard: 'credentials',
    reason: guardReasons.skip(guardReasons.credentials.path(home)),
    command: `Grep ${ home }`,
  });
});

test('passes a Grep with no path in the project', (t) => {
  const { context } = makeFixture(t);

  assert.deepEqual(getToolVerdict('Grep', { pattern: 'x' }, context), PASS);
});

test('skips a Grep rooted at a folder that holds a place of credentials', (t) => {
  const { context, home } = makeFixture(t);

  assert.deepEqual(getToolVerdict('Grep', { pattern: 'x', path: '~/.config' }, context), {
    kind: 'skip',
    guard: 'credentials',
    reason: guardReasons.skip(guardReasons.credentials.path(join(home, '.config'))),
    command: 'Grep ~/.config',
  });
});

test('passes a Grep rooted at a folder that holds no place of credentials', (t) => {
  const { context, home } = makeFixture(t);

  mkdirSync(join(home, '.config', 'git'), { recursive: true });

  assert.deepEqual(
    getToolVerdict('Grep', { pattern: 'x', path: '~/.config/git' }, context),
    PASS,
  );
});

test('skips a Grep rooted at a link to the home directory by its real form', (t) => {
  const { context, home, root } = makeFixture(t);
  const link = join(root, 'home-link');

  symlinkSync(home, link);

  assert.deepEqual(getToolVerdict('Grep', { pattern: 'x', path: link }, context), {
    kind: 'skip',
    guard: 'credentials',
    reason: guardReasons.skip(guardReasons.credentials.path(home)),
    command: `Grep ${ link }`,
  });
});

test('skips a Grep rooted at the home directory in another case where case is ignored', (t) => {
  const { context, home } = makeFixture(t, 'darwin');
  const upper = home.toUpperCase();
  const verdict = getToolVerdict('Grep', { pattern: 'x', path: upper }, context);

  assert.ok(verdict.kind === 'skip');
  assert.deepEqual({ ...verdict, reason: verdict.reason.toLowerCase() }, {
    kind: 'skip',
    guard: 'credentials',
    reason: guardReasons.skip(guardReasons.credentials.path(home)).toLowerCase(),
    command: `Grep ${ upper }`,
  });
});

test('passes a Glob in ~/.ssh, which lists names only', (t) => {
  const { context } = makeFixture(t);

  assert.deepEqual(getToolVerdict('Glob', { pattern: '*', path: '~/.ssh' }, context), PASS);
});

test('passes a Read of the record of the run', (t) => {
  const { context, runDirectory } = makeFixture(t);

  assert.deepEqual(
    getToolVerdict('Read', { file_path: join(runDirectory, 'record.jsonl') }, context),
    PASS,
  );
});

test('backs up an untracked file before a MultiEdit of it', (t) => {
  const { context, root } = makeFixture(t);
  const path = join(root, 'untracked.txt');

  assert.deepEqual(
    getToolVerdict('MultiEdit', { file_path: path, edits: [] }, context),
    { kind: 'backup', paths: [path] },
  );
});

test('judges a tool it does not know that names a file as a write', (t) => {
  const { context, outside } = makeFixture(t);
  const path = join(outside, 'a.txt');

  assert.deepEqual(
    getToolVerdict('FutureWrite', { file_path: path }, context),
    { kind: 'backup', paths: [path] },
  );
});

test('refuses a Write to the record of the run', (t) => {
  const { context, runDirectory } = makeFixture(t);
  const path = join(runDirectory, 'record.jsonl');

  assert.deepEqual(getToolVerdict('Write', { file_path: path, content: '{}' }, context), {
    kind: 'refuse',
    guard: 'no-backup',
    cause: 'critical-path',
    reason: guardReasons.runFile(path),
  });
});

test('refuses a Write or an Edit of another run\'s files and of the runs\' ignore file', (t) => {
  const { context, root } = makeFixture(t);
  const other = getRunDirectory(root, 'other-session', '2026-10-01T08:00:00.000Z');
  const record = join(other, 'record.jsonl');
  const copy = join(other, 'backups', 'a.txt');
  const finish = join(other, 'finish.json');
  const ignore = join(root, '.yapus', 'afk', '.gitignore');
  const edit = { old_string: 'a', new_string: 'b' };

  mkdirSync(dirname(copy), { recursive: true });
  writeFileSync(record, '');
  writeFileSync(copy, 'a\n');
  writeFileSync(finish, '{}\n');

  assert.deepEqual([
    getToolVerdict('Write', { file_path: record, content: '{}' }, context),
    getToolVerdict('Edit', { file_path: copy, ...edit }, context),
    getToolVerdict('Write', { file_path: finish, content: '{}' }, context),
    getToolVerdict('Write', { file_path: ignore, content: '' }, context),
    getToolVerdict('Edit', { file_path: ignore, ...edit }, context),
  ], [record, copy, finish, ignore, ignore].map((path) => ({
    kind: 'refuse',
    guard: 'no-backup',
    cause: 'critical-path',
    reason: guardReasons.runFile(path),
  })));
});

test('passes a Write of the finish list of the run', (t) => {
  const { context, runDirectory } = makeFixture(t);

  const path = join(runDirectory, 'finish.json');

  assert.deepEqual(getToolVerdict('Write', { file_path: path, content: '{}' }, context), PASS);
});

test('passes a Write or an Edit of the run\'s finish list, another run\'s refused', (t) => {
  const { context, root, runDirectory } = makeFixture(t);
  const finish = join(runDirectory, 'finish.json');
  const other = join(
    getRunDirectory(root, 'other-session', '2026-12-01T09:00:00.000Z'),
    'finish.json',
  );
  const edit = { old_string: '{}', new_string: '[]' };

  for (const path of [finish, other]) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, '{}\n');
  }

  assert.deepEqual([
    getToolVerdict('Write', { file_path: finish, content: '{}' }, context),
    getToolVerdict('Edit', { file_path: finish, ...edit }, context),
    getToolVerdict('Write', { file_path: other, content: '{}' }, context),
    getToolVerdict('Edit', { file_path: other, ...edit }, context),
  ], [
    { kind: 'backup', paths: [finish] },
    { kind: 'backup', paths: [finish] },
    ...[other, other].map((path) => ({
      kind: 'refuse',
      guard: 'no-backup',
      cause: 'critical-path',
      reason: guardReasons.runFile(path),
    })),
  ]);
});

test('refuses a Write to a file of the run in another case where case is ignored', (t) => {
  const { context, runDirectory } = makeFixture(t, 'darwin');
  const path = join(runDirectory.replace('/.yapus/', '/.YAPUS/'), 'record.jsonl');
  const verdict = getToolVerdict('Write', { file_path: path, content: '{}' }, context);

  assert.ok(verdict.kind === 'refuse');
  assert.deepEqual({ ...verdict, reason: verdict.reason.toLowerCase() }, {
    kind: 'refuse',
    guard: 'no-backup',
    cause: 'critical-path',
    reason: guardReasons.runFile(path).toLowerCase(),
  });
});

test('skips a Write under ~/.SSH as credentials where case is ignored', (t) => {
  const { context, home } = makeFixture(t, 'darwin');
  const verdict = getToolVerdict('Write', { file_path: '~/.SSH/config', content: 'x' }, context);
  const path = join(home, '.SSH', 'config');

  assert.ok(verdict.kind === 'skip');
  assert.deepEqual({ ...verdict, reason: verdict.reason.toLowerCase() }, {
    kind: 'skip',
    guard: 'credentials',
    reason: guardReasons.skip(guardReasons.credentials.path(path)).toLowerCase(),
    command: 'Write ~/.SSH/config',
  });
});

test('skips a Write of ~/.Npmrc as credentials where case is ignored', (t) => {
  const { context, home } = makeFixture(t, 'win32');
  const verdict = getToolVerdict('Write', { file_path: '~/.Npmrc', content: 'token' }, context);

  assert.ok(verdict.kind === 'skip');
  assert.deepEqual({ ...verdict, reason: verdict.reason.toLowerCase() }, {
    kind: 'skip',
    guard: 'credentials',
    reason: guardReasons.skip(guardReasons.credentials.path(join(home, '.Npmrc'))).toLowerCase(),
    command: 'Write ~/.Npmrc',
  });
});

test('passes a Write of a new file beside ~/.ssh where case is ignored', (t) => {
  const { context } = makeFixture(t, 'darwin');

  assert.deepEqual(
    getToolVerdict('Write', { file_path: '~/.sshx/config', content: 'x' }, context),
    PASS,
  );
});

test('refuses an Edit of the run state in the state directory', (t) => {
  const { context, dataDir } = makeFixture(t);
  const path = join(dataDir, 'sessions', 'afk-session', 'autonomia', 'afk.json');
  const input = { file_path: path, old_string: 'a', new_string: 'b' };

  assert.deepEqual(getToolVerdict('Edit', input, context), {
    kind: 'refuse',
    guard: 'no-backup',
    cause: 'critical-path',
    reason: guardReasons.runFile(path),
  });
});

test('passes a Write of a new file beside the state directory', (t) => {
  const { context, dataDir } = makeFixture(t);

  assert.deepEqual(
    getToolVerdict('Write', { file_path: `${ dataDir }-notes.txt`, content: 'x' }, context),
    PASS,
  );
});

test('refuses a Write into the plugin data dir and state dir, through a link too', (t) => {
  const { context, dataDir, outside, root } = makeFixture(t);
  const pluginDataDir = join(outside, 'plugins', 'data', 'autonomia-inline');
  const marker = join(pluginDataDir, 'afk-active');
  const linked = join(outside, 'linked-data');
  const apart = { ...context, pluginDataDir };
  const asLink = { ...context, pluginDataDir: linked };
  const write = (path: string, at: ToolContext): GuardVerdict => getToolVerdict(
    'Write',
    { file_path: path, content: 'x' },
    at,
  );

  mkdirSync(pluginDataDir, { recursive: true });
  writeFileSync(marker, '');
  symlinkSync(pluginDataDir, join(root, 'data-link'));
  symlinkSync(pluginDataDir, linked);

  assert.deepEqual([
    write(marker, apart),
    write(join(pluginDataDir, 'afk-stop-fallbacks'), apart),
    write(join(root, 'data-link', 'afk-active'), apart),
    write(marker, asLink),
    write(join(dataDir, 'global', 'orchestra', 'mode'), apart),
    write(`${ pluginDataDir }-notes.txt`, apart),
  ], [
    ...[
      marker,
      join(pluginDataDir, 'afk-stop-fallbacks'),
      marker,
      marker,
      join(dataDir, 'global', 'orchestra', 'mode'),
    ]
      .map((path) => ({
        kind: 'refuse',
        guard: 'no-backup',
        cause: 'critical-path',
        reason: guardReasons.runFile(path),
      })),
    PASS,
  ]);
});

test('refuses a Bash write into the state dir through a link and the .. after it', (t) => {
  const { context, dataDir, root } = makeFixture(t);
  const sessions = join(dataDir, 'sessions');

  mkdirSync(sessions, { recursive: true });
  symlinkSync(sessions, join(root, 'alias'));

  assert.deepEqual(getToolVerdict('Bash', { command: 'echo test > alias/../mode' }, context), {
    kind: 'refuse',
    guard: 'no-backup',
    cause: 'critical-path',
    reason: guardReasons.runFile(join(dataDir, 'mode')),
  });
});

test('skips a Bash read of a glob under ~/.ssh reached through a link and its ..', (t) => {
  const { context, home, root } = makeFixture(t);
  const command = 'cat l/../.s*/config';

  mkdirSync(join(home, 'x'));
  symlinkSync(join(home, 'x'), join(root, 'l'));

  assert.deepEqual(getToolVerdict('Bash', { command }, context), {
    kind: 'skip',
    guard: 'credentials',
    reason: guardReasons.skip(guardReasons.credentials.path(join(home, '.ssh'))),
    command,
  });
});

test('refuses a Write into the state dir through a link and a new directory', (t) => {
  const { context, dataDir, root } = makeFixture(t);
  const input = { file_path: join(root, 'state-link', 'new', 'mode'), content: 'x' };

  symlinkSync(dataDir, join(root, 'state-link'));

  assert.deepEqual(getToolVerdict('Write', input, context), {
    kind: 'refuse',
    guard: 'no-backup',
    cause: 'critical-path',
    reason: guardReasons.runFile(join(dataDir, 'new', 'mode')),
  });
});

interface TwoRoots {
  readonly stateRoot: string;
  readonly workRoot: string;
  // The run's directory, under the state root.
  readonly runDirectory: string;
  readonly context: ToolContext;
}

// A two-root run: a repository with a tracked file, the state root, and a
// linked worktree of it on its own branch in a directory apart, the work
// root, where the call runs.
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
    runDirectory: realpathSync(afkRun.state.runDirectory),
    context: {
      cwd: workRoot,
      home: realpathSync(makeTempDir(t)),
      env: getGitEnv(process.env),
      dataDir: realpathSync(afkRun.dataDir),
      pluginDataDir: realpathSync(afkRun.pluginDataDir),
      platform: 'linux',
      run: afkRun.state,
    },
  };
}

test('refuses a Write to a run file under either root of a two-root run', (t) => {
  const { context, runDirectory, stateRoot, workRoot } = makeTwoRoots(t);
  const workRecord = join(workRoot, runDirectory.slice(stateRoot.length + 1), 'record.jsonl');
  const stateRecord = join(runDirectory, 'record.jsonl');

  assert.deepEqual([
    getToolVerdict('Write', { file_path: workRecord, content: '{}' }, context),
    getToolVerdict('Write', { file_path: stateRecord, content: '{}' }, context),
  ], [workRecord, stateRecord].map((path) => ({
    kind: 'refuse',
    guard: 'no-backup',
    cause: 'critical-path',
    reason: guardReasons.runFile(path),
  })));
});

test('backs up by the work root of a two-root run, a tracked file of the state root too', (t) => {
  const { context, stateRoot, workRoot } = makeTwoRoots(t);

  assert.deepEqual([
    getToolVerdict('Write', { file_path: join(stateRoot, 'tracked.txt'), content: 'x' }, context),
    getToolVerdict('Write', { file_path: join(workRoot, 'tracked.txt'), content: 'x' }, context),
  ], [{ kind: 'backup', paths: [join(stateRoot, 'tracked.txt')] }, PASS]);
});

test('refuses an ExitWorktree that removes the worktree, and passes one that keeps it', (t) => {
  const { context } = makeTwoRoots(t);

  assert.deepEqual([
    getToolVerdict('ExitWorktree', { action: 'remove', discard_changes: true }, context),
    getToolVerdict('ExitWorktree', { action: 'keep' }, context),
  ], [{
    kind: 'refuse',
    guard: 'no-backup',
    cause: 'critical-path',
    reason: toolReasons.exitWorktreeRemove,
  }, PASS]);
});
