import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, truncateSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { projectIdentity } from '../../../hooks/shared/history/project-identity.ts';
import { treeStamp } from '../../../hooks/shared/history/tree-stamp.ts';
import { getGitEnv, runGit } from '../../helpers/run-git.ts';
import { makeLab } from '../fixtures/make-lab.ts';

// Sparse, so it takes no disk space, and too large to hash within the limit.
const SPARSE_BYTES = 64 * 1024 ** 3;

// A PATH whose git waits the given seconds before a status and runs the real
// git otherwise. The wait holds no pipe, so killing the script ends the call.
function slowStatus(root: string, seconds: number): string {
  const bin = join(root, 'bin');
  const path = process.env.PATH ?? '';

  mkdirSync(bin);
  writeFileSync(join(bin, 'git'), '#!/bin/sh\n'
    + `case " $* " in *" status "*) sleep ${ String(seconds) } <&- >&- 2>&- ;; esac\n`
    + `PATH='${ path.replaceAll("'", "'\\''") }' exec git "$@"\n`, { mode: 0o755 });

  return `${ bin }:${ path }`;
}

// Adds to the index alone, since some file systems refuse a name that is not UTF-8.
function stageName(cwd: string, name: Buffer): void {
  const [entry = ''] = runGit(['ls-files', '--stage', 'src/words.ts'], cwd).split('\t');

  execFileSync('git', ['update-index', '-z', '--index-info'], {
    cwd, env: getGitEnv(process.env),
    input: Buffer.concat([Buffer.from(`${ entry }\t`), name, Buffer.from([0])]),
  });
}

test('uses the common Git directory for history and the worktree for checks', (t) => {
  const { cwd, root, env } = makeLab(t);
  const second = join(root, 'second');
  const clone = join(root, 'clone');

  runGit(['worktree', 'add', '-q', '-b', 'second', second], cwd);
  runGit(['clone', '-q', '--no-local', cwd, clone], root);
  runGit(['remote', 'add', 'origin', cwd], cwd);

  const original = projectIdentity(join(cwd, 'src'), env);
  const worktree = projectIdentity(second, env);

  assert.equal(original.id, worktree.id);
  assert.notEqual(original.id, projectIdentity(clone, env).id);
  assert.notEqual(original.directory, worktree.directory);
  assert.notEqual(treeStamp(original, env).digest, treeStamp(worktree, env).digest);
});

test('invalidates checks on index changes, unstaged changes and untracked contents', (t) => {
  const { cwd, env } = makeLab(t);
  const identity = projectIdentity(cwd, env);
  const capture = () => treeStamp(identity, env).digest;
  const file = join(cwd, 'more');
  const clean = capture();

  writeFileSync(file, 'first');
  const extra = capture();

  writeFileSync(file, 'other');
  const edited = capture();

  runGit(['add', 'more'], cwd);
  const staged = capture();

  writeFileSync(file, 'third');

  assert.equal(new Set([clean, extra, edited, staged, capture()]).size, 5);
});

test('names a directory outside Git as the cause of a refused stamp', (t) => {
  const { root, env } = makeLab(t);
  const plain = join(root, 'plain');

  mkdirSync(plain);

  assert.throws(() => treeStamp(projectIdentity(plain, env), env), {
    message: `No Git repository at ${ plain }. `
      + 'Run checks and handoffs in a repository with a commit',
  });
});

test('names a branch with no commit as the cause of a refused stamp', (t) => {
  const { root, env } = makeLab(t);
  const fresh = join(root, 'fresh');

  runGit(['init', '-q', fresh], root);

  assert.throws(() => treeStamp(projectIdentity(fresh, env), env), {
    message: `HEAD names no commit at ${ fresh }. Make the first commit, then retry`,
  });
});

test('stamps a tree whose Git status takes longer than a single Git call may', (t) => {
  const { cwd, root, env } = makeLab(t);
  const identity = projectIdentity(cwd, env);

  assert.equal(treeStamp(identity, { ...env, PATH: slowStatus(root, 6) }).changed, 0);
});

test('names Git status as the unfinished step when the stamp passes its limit', (t) => {
  const { cwd, root, env } = makeLab(t);
  const identity = projectIdentity(cwd, env);

  assert.throws(() => treeStamp(identity, { ...env, PATH: slowStatus(root, 12) }), {
    message: `Tree stamp incomplete after 8 s, at git status in ${ cwd }. `
      + 'Ignore or commit large or generated files, then retry',
  });
});

test('names the file being hashed when the stamp passes its limit', (t) => {
  const { cwd, env } = makeLab(t);
  const big = join(cwd, 'big');

  writeFileSync(big, '');
  truncateSync(big, SPARSE_BYTES);

  assert.throws(() => treeStamp(projectIdentity(cwd, env), env), {
    message: `Tree stamp incomplete after 8 s, at ${ big }. `
      + 'Ignore or commit large or generated files, then retry',
  });
});

test('tells apart changed paths that are not UTF-8', (t) => {
  const { cwd, env } = makeLab(t);
  const identity = projectIdentity(cwd, env);

  stageName(cwd, Buffer.from([0x62, 0xff]));
  const first = treeStamp(identity, env).digest;

  runGit(['reset', '-q'], cwd);
  stageName(cwd, Buffer.from([0x62, 0xfe]));

  assert.notEqual(treeStamp(identity, env).digest, first);
});

test('invalidates checks on edits of a file whose name Git quotes', (t) => {
  const { cwd, env } = makeLab(t);
  const file = join(cwd, 'a "b\\c\té');
  const capture = () => treeStamp(projectIdentity(cwd, env), env).digest;

  writeFileSync(file, 'first');
  const first = capture();

  writeFileSync(file, 'other');

  assert.notEqual(capture(), first);
});

test('keeps a registered worktree inside the checkout out of its stamp', (t) => {
  const { cwd, env } = makeLab(t);
  const inner = join(cwd, 'inner');
  const identity = projectIdentity(cwd, env);

  runGit(['worktree', 'add', '-q', '-b', 'inner', inner], cwd);
  const before = treeStamp(identity, env);

  writeFileSync(join(inner, 'more'), 'first');

  assert.equal(before.changed, 1);
  assert.equal(treeStamp(identity, env).digest, before.digest);
});

test('invalidates checks on edits inside a nested repository', (t) => {
  const { cwd, env } = makeLab(t);
  const nested = join(cwd, 'nested');
  const identity = projectIdentity(cwd, env);
  const capture = () => treeStamp(identity, env).digest;

  runGit(['init', '-q', nested], cwd);
  writeFileSync(join(nested, 'more'), 'first');
  const first = capture();

  writeFileSync(join(nested, 'more'), 'other');

  assert.notEqual(capture(), first);
});

test('runs no file system monitor a nested repository configures', (t) => {
  const { cwd, root, env } = makeLab(t);
  const nested = join(cwd, 'nested');
  const monitor = join(root, 'monitor');
  const marker = join(root, 'marker');

  writeFileSync(monitor, `#!/bin/sh\ntouch '${ marker }'\n`, { mode: 0o755 });
  runGit(['init', '-q', nested], cwd);
  runGit(['config', 'core.fsmonitor', monitor], nested);
  writeFileSync(join(nested, 'more'), 'first');
  treeStamp(projectIdentity(cwd, env), env);

  assert.equal(existsSync(marker), false);
});

test('runs no index hook of a nested repository', (t) => {
  const { cwd, root, env } = makeLab(t);
  const nested = join(cwd, 'nested');
  const marker = join(root, 'marker');

  runGit(['init', '-q', nested], cwd);
  writeFileSync(join(nested, 'more'), 'first');
  runGit(['add', 'more'], nested);
  runGit(['-c', 'user.name=Lab', '-c', 'user.email=test@example.invalid',
    'commit', '-qm', 'test(tests): add a nested commit'], nested);
  writeFileSync(join(nested, '.git/hooks/post-index-change'), `#!/bin/sh\ntouch '${ marker }'\n`,
    { mode: 0o755 });
  writeFileSync(join(nested, 'more'), 'other');
  treeStamp(projectIdentity(cwd, env), env);

  assert.equal(existsSync(marker), false);
});

test('invalidates checks on edits inside a dirty submodule', (t) => {
  const { cwd, root, env } = makeLab(t);
  const source = join(root, 'source');
  const identity = projectIdentity(cwd, env);
  const capture = () => treeStamp(identity, env).digest;

  runGit(['init', '-q', source], root);
  writeFileSync(join(source, 'more'), 'first');
  runGit(['add', 'more'], source);
  runGit(['-c', 'user.name=Lab', '-c', 'user.email=test@example.invalid',
    'commit', '-qm', 'test(tests): add a submodule'], source);
  runGit(['-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', source, 'sub'], cwd);
  runGit(['commit', '-qm', 'test(tests): add a submodule'], cwd);
  writeFileSync(join(cwd, 'sub/more'), 'second');
  const dirty = capture();

  writeFileSync(join(cwd, 'sub/more'), 'third');

  assert.notEqual(capture(), dirty);
});
