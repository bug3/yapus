import assert from 'node:assert/strict';
import {
  chmodSync, existsSync, readdirSync, readFileSync, realpathSync, statSync, utimesSync,
  writeFileSync,
} from 'node:fs';
import { delimiter, join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { execWithInput } from '../../../../../../hooks/shared/spawn/spawn-with-input.ts';
import {
  getRestorePointRef,
} from '../../../../../../hooks/claude/autonomia/afk/restore-point/get-restore-point-ref.ts';
import {
  recordRestorePoint,
  removeRestorePoint,
} from '../../../../../../hooks/shared/afk/restore/record-restore-point.ts';
import {
  getTreeStamp,
} from '../../../../../../hooks/shared/afk/restore/get-tree-stamp.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';
import { makeTempFiles, makeTempRepo } from '../../../../../helpers/make-temp-repo.ts';
import { getGitEnv, runGit } from '../../../../../helpers/run-git.ts';
import { makeAfkRun } from '../../../shared/afk/helpers/make-afk-run.ts';

const REF = getRestorePointRef('2026-11-30T11-23-04Z');
const FILES = [
  { path: 'staged.md', text: 'committed\n' },
  { path: 'unstaged.md', text: 'committed\n' },
  { path: '.gitignore', text: '*.log\n' },
];

const ENV_NAME = 'env identity';
const ENV_EMAIL = 'env@example.invalid';
const MOVED_NAME = 'moved identity';
const MOVED_EMAIL = 'moved@example.invalid';
const IDENTITY = {
  GIT_AUTHOR_NAME: ENV_NAME,
  GIT_AUTHOR_EMAIL: ENV_EMAIL,
  GIT_COMMITTER_NAME: ENV_NAME,
  GIT_COMMITTER_EMAIL: ENV_EMAIL,
} as const;
// About 1.1 MB of for-each-ref lines, past spawnSync's default of 1 MiB.
const MANY_BRANCHES = 4200;
const BRANCH_NAME_TAIL = 'x'.repeat(200);
// More than the 500 refs of the restore point's first transaction.
const SOME_BRANCHES = 600;
const TAKEN_BRANCH = 550;
const BRANCH_DIGITS = 5;
const REFS_PER_SETUP = 500;

interface ChangedRepo {
  readonly root: string;
  readonly branch: string;
}

test('holds the branch, the head and every branch and tag value', (t) => {
  const { root, branch } = makeChangedRepo(t);
  const point = recordRestorePoint(root, REF);

  assert.deepEqual(
    [point.branch, point.head, point.refs],
    [
      branch,
      read(root, ['rev-parse', 'HEAD']),
      Object.fromEntries([
        [branch, read(root, ['rev-parse', 'HEAD'])],
        ['refs/heads/feature', read(root, ['rev-parse', 'feature'])],
        ['refs/tags/light', read(root, ['rev-parse', 'light'])],
        ['refs/tags/v1', read(root, ['rev-parse', 'v1'])],
      ]),
    ],
  );
});

test('commits the index on the head with the staged change and not the unstaged one', (t) => {
  const { root } = makeChangedRepo(t);
  const indexTree = read(root, ['write-tree']);
  const point = recordRestorePoint(root, REF);

  assert.deepEqual(
    [
      read(root, ['rev-parse', `${ point.index }^{tree}`]),
      read(root, ['rev-parse', `${ point.index }^`]),
      read(root, ['show', `${ point.index }:staged.md`]),
      read(root, ['show', `${ point.index }:unstaged.md`]),
    ],
    [indexTree, read(root, ['rev-parse', 'HEAD']), 'staged', 'committed'],
  );
});

test('commits the working tree on the index with the untracked file, not the ignored one', (t) => {
  const { root } = makeChangedRepo(t);
  const point = recordRestorePoint(root, REF);

  assert.deepEqual(
    [
      read(root, ['rev-parse', `${ point.workingTree }^{tree}`]),
      read(root, ['rev-parse', `${ point.workingTree }^`]),
      read(root, ['ls-tree', '--name-only', point.workingTree]).split('\n'),
      read(root, ['show', `${ point.workingTree }:staged.md`]),
      read(root, ['show', `${ point.workingTree }:unstaged.md`]),
    ],
    [
      getTreeStamp(root),
      point.index,
      ['.gitignore', 'staged.md', 'unstaged.md', 'untracked.md'],
      'staged',
      'unstaged',
    ],
  );
});

test('keeps the point under the ref: the two commits and each branch and tag', (t) => {
  const { root, branch } = makeChangedRepo(t);
  const point = recordRestorePoint(root, REF);
  const kept = read(root, ['for-each-ref', '--format=%(refname) %(objectname)', REF]);

  assert.deepEqual(kept.split('\n').sort(), [
    `${ REF }/${ branch.slice('refs/'.length) } ${ point.head ?? '' }`,
    `${ REF }/heads/feature ${ point.refs['refs/heads/feature'] ?? '' }`,
    `${ REF }/index ${ point.index }`,
    `${ REF }/tags/light ${ point.refs['refs/tags/light'] ?? '' }`,
    `${ REF }/tags/v1 ${ point.refs['refs/tags/v1'] ?? '' }`,
    `${ REF }/working-tree ${ point.workingTree }`,
  ].sort());
});

test('leaves the repository\'s index, working tree, branch and refs as they are', (t) => {
  const { root } = makeChangedRepo(t);
  const before = readRepository(root);

  recordRestorePoint(root, REF);

  assert.deepEqual(readRepository(root), before);
});

test('records a staged change without rewriting the index or its permissions', (t) => {
  const { root } = makeChangedRepo(t);
  const index = join(root, '.git', 'index');

  chmodSync(index, 0o640);
  const before = readFileSync(index);

  recordRestorePoint(root, REF);

  assert.deepEqual(readFileSync(index), before);
  assert.equal(statSync(index).mode & 0o777, 0o640);
});

test('the Claude diagnostic keeps the Git operation name on a working tree failure', (t) => {
  const bin = makeTempDir(t);
  const root = realpathSync(makeTempRepo(t));
  const source = new URL('../../../../../../hooks/shared/afk/restore/get-tree-stamp.ts',
    import.meta.url);
  const env = getGitEnv(process.env);

  writeFileSync(join(bin, 'git'), [
    '#!/bin/sh', 'case " $* " in *" write-tree "*) echo fixture >&2; exit 2 ;; esac',
    'PATH="$ACTUAL" exec git "$@"', '',
  ].join('\n'), { mode: 0o700 });

  const diagnostic = execWithInput(process.execPath, ['--input-type=module', '-e', [
    `import { getTreeStamp } from ${ JSON.stringify(source.href) };`,
    'try { getTreeStamp(process.cwd()); } catch (error) { console.log(error.message); }',
  ].join('\n')], {
    cwd: root, encoding: 'utf8', timeout: 10000,
    env: { ...env, ACTUAL: env.PATH, PATH: `${ bin }${ delimiter }${ env.PATH ?? '' }` },
  });

  assert.equal(diagnostic.trim(), `git write-tree in ${ root }: fixture`);
});

test('a temporary index cannot expire the split base of the checkout', (t) => {
  const { root } = makeChangedRepo(t);
  const gitDir = join(root, '.git');
  const bases = () => readdirSync(gitDir).filter((name) => name.startsWith('sharedindex.'));

  runGit(['config', 'core.splitIndex', 'true'], root);
  runGit(['config', 'splitIndex.sharedIndexExpire', 'now'], root);
  runGit(['config', 'splitIndex.maxPercentChange', '0'], root);
  runGit(['update-index', '--split-index'], root);
  const base = read(root, ['rev-parse', '--path-format=absolute', '--shared-index-path']);
  const before = readFileSync(base);
  const index = readFileSync(join(gitDir, 'index'));
  const initial = bases();

  writeFileSync(join(root, 'new.md'), 'more changes\n');
  utimesSync(base, 1, 1);
  recordRestorePoint(root, REF);
  assert.deepEqual(bases(), initial);
  assert.deepEqual(readFileSync(base), before);
  assert.deepEqual(readFileSync(join(gitDir, 'index')), index);
});

test('leaves the run directory out of the working tree commit', (t) => {
  const run = makeAfkRun(t, { files: FILES });

  writeFileSync(join(run.state.runDirectory, 'record.jsonl'), '{}\n');

  const point = recordRestorePoint(run.projectRoot, REF);

  assert.deepEqual(
    read(run.projectRoot, ['ls-tree', '-r', '--name-only', point.workingTree]).split('\n'),
    ['.gitignore', 'staged.md', 'unstaged.md'],
  );
});

test('holds no branch when HEAD is detached', (t) => {
  const { root } = makeChangedRepo(t);

  runGit(['checkout', '--quiet', '--detach'], root);

  const point = recordRestorePoint(root, REF);

  assert.deepEqual([point.branch, point.head], [undefined, read(root, ['rev-parse', 'HEAD'])]);
});

test('holds no head and an index commit with no parent before the first commit', (t) => {
  const root = makeTempRepo(t);
  const index = join(root, '.git', 'index');

  writeFileSync(join(root, 'new.md'), 'new\n');
  assert.equal(existsSync(index), false);

  const point = recordRestorePoint(root, REF);

  assert.equal(existsSync(index), false);
  assert.deepEqual(
    [
      point.branch,
      point.head,
      point.refs,
      read(root, ['rev-list', '--count', point.index]),
      read(root, ['show', `${ point.workingTree }:new.md`]),
    ],
    [read(root, ['symbolic-ref', 'HEAD']), undefined, {}, '1', 'new'],
  );
});

test('removes every ref of the point and no other ref', (t) => {
  const { root } = makeChangedRepo(t);
  const other = getRestorePointRef('2026-11-30T12-00-00Z');

  recordRestorePoint(root, REF);
  recordRestorePoint(root, other);
  removeRestorePoint(root, REF);

  assert.deepEqual(
    [read(root, ['for-each-ref', REF]), read(root, ['for-each-ref', other]) === ''],
    ['', false],
  );
});

test('throws naming git\'s cause when a ref of the point cannot be removed', (t) => {
  const { root } = makeChangedRepo(t);

  recordRestorePoint(root, REF);
  writeFileSync(join(root, '.git', REF, 'index.lock'), '');

  assert.throws(
    () => {
      removeRestorePoint(root, REF);
    },
    /^Error: git update-ref --stdin in .+: fatal: .*index\.lock/u,
  );
});

test('refuses a ref that holds a point already, adding no ref', (t) => {
  const { root } = makeChangedRepo(t);

  recordRestorePoint(root, REF);

  const before = read(root, ['for-each-ref', REF]);

  writeFileSync(join(root, 'untracked.md'), 'changed\n');
  runGit(['branch', 'later'], root);

  assert.throws(() => recordRestorePoint(root, REF), /git update-ref --stdin/u);
  assert.equal(read(root, ['for-each-ref', REF]), before);
});

test('commits with the identity the environment gives, as git commit does', (t) => {
  const { root } = makeChangedRepo(t);

  setEnv(t, IDENTITY);

  const point = recordRestorePoint(root, REF);

  assert.equal(
    read(root, ['log', '--format=%an|%ae|%cn|%ce', '-1', point.workingTree]),
    [ENV_NAME, ENV_EMAIL, ENV_NAME, ENV_EMAIL].join('|'),
  );
});

test('commits with an identity that lives only in a global config moved elsewhere', (t) => {
  const { root } = makeChangedRepo(t);
  const movedConfig = join(makeTempDir(t), 'moved.gitconfig');

  runGit(['config', '--unset', 'user.name'], root);
  runGit(['config', '--unset', 'user.email'], root);
  writeFileSync(movedConfig, `[user]\n\tname = ${ MOVED_NAME }\n\temail = ${ MOVED_EMAIL }\n`);
  setEnv(t, { GIT_CONFIG_GLOBAL: movedConfig });

  const point = recordRestorePoint(root, REF);

  assert.equal(
    read(root, ['log', '--format=%an|%ae|%cn|%ce', '-1', point.index]),
    [MOVED_NAME, MOVED_EMAIL, MOVED_NAME, MOVED_EMAIL].join('|'),
  );
});

test('holds every branch when their list passes a megabyte', (t) => {
  const { root } = makeChangedRepo(t);
  const head = read(root, ['rev-parse', 'HEAD']);
  const names = getBranchNames(MANY_BRANCHES, `-${ BRANCH_NAME_TAIL }`);

  createRefs(root, names, head);

  const point = recordRestorePoint(root, REF);

  assert.deepEqual(
    [
      names.filter((name) => point.refs[name] === head).length,
      read(root, ['for-each-ref', '--count=1', '--format=%(objectname)', `${ REF }/heads/many`]),
      read(root, ['for-each-ref', '--format=-', `${ REF }/heads/many`]).split('\n').length,
    ],
    [MANY_BRANCHES, head, MANY_BRANCHES],
  );
});

test('deletes the refs of its first transaction when a later one fails', (t) => {
  const { root } = makeChangedRepo(t);
  const head = read(root, ['rev-parse', 'HEAD']);
  const names = getBranchNames(SOME_BRANCHES, '');
  const taken = `${ REF }/${ (names[TAKEN_BRANCH] ?? '').slice('refs/'.length) }`;

  createRefs(root, names, head);
  createRefs(root, [taken], head);

  assert.throws(() => recordRestorePoint(root, REF), /git update-ref --stdin/u);
  assert.equal(read(root, ['for-each-ref', '--format=%(refname)', REF]), taken);
});

test('throws outside a git work tree', (t) => {
  assert.throws(() => recordRestorePoint(makeTempDir(t), REF), /git symbolic-ref --quiet HEAD/u);
});

// A repository with a commit of FILES on its branch, a second branch, a
// lightweight and an annotated tag, a staged change, an unstaged change, an
// untracked file and an ignored one.
function makeChangedRepo(t: TestContext): ChangedRepo {
  const root = makeTempFiles(t, FILES);

  runGit(['add', '--all'], root);
  runGit(['commit', '--quiet', '--message', 'start'], root);
  runGit(['branch', 'feature'], root);
  runGit(['tag', 'light'], root);
  runGit(['tag', '--annotate', '--message', 'v1', 'v1'], root);
  writeFileSync(join(root, 'staged.md'), 'staged\n');
  runGit(['add', 'staged.md'], root);
  writeFileSync(join(root, 'unstaged.md'), 'unstaged\n');
  writeFileSync(join(root, 'untracked.md'), 'untracked\n');
  writeFileSync(join(root, 'build.log'), 'ignored\n');

  return { root, branch: read(root, ['symbolic-ref', 'HEAD']) };
}

// refs/heads/many/<n><tail> for n from 0, padded to sort as numbers.
function getBranchNames(count: number, tail: string): string[] {
  return [...new Array<undefined>(count).keys()].map((n) =>
    `refs/heads/many/${ String(n).padStart(BRANCH_DIGITS, '0') }${ tail }`);
}

// Creates each ref on the object, REFS_PER_SETUP to a transaction.
function createRefs(root: string, names: readonly string[], object: string): void {
  for (let start = 0; start < names.length; start += REFS_PER_SETUP) {
    const lines = names.slice(start, start + REFS_PER_SETUP)
      .map((name) => `create ${ name } ${ object }\n`);

    execWithInput('git', ['update-ref', '--stdin'], {
      cwd: root,
      env: getGitEnv(process.env),
      input: lines.join(''),
      timeout: 10000,
    });
  }
}

// Sets each variable in process.env for the test and gives back the values it
// replaced when the test ends.
function setEnv(t: TestContext, values: Readonly<Record<string, string>>): void {
  const saved = { ...process.env };

  t.after(() => {
    for (const name of Object.keys(values)) {
      const value = saved[name];

      if (value === undefined) {
        Reflect.deleteProperty(process.env, name);
      } else {
        process.env[name] = value;
      }
    }
  });
  Object.assign(process.env, values);
}

function readRepository(root: string): readonly string[] {
  return [
    read(root, ['status', '--porcelain', '--ignored']),
    read(root, ['diff', '--cached']),
    read(root, ['symbolic-ref', 'HEAD']),
    read(root, ['for-each-ref', 'refs/heads', 'refs/tags']),
  ];
}

function read(root: string, args: readonly string[]): string {
  return runGit(args, root).trim();
}
