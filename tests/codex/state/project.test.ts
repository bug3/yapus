import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { execWithInput } from '../../../hooks/shared/spawn/spawn-with-input.ts';
import { projectIdentity } from '../../../hooks/shared/history/project-identity.ts';
import { treeStamp } from '../../../hooks/shared/history/tree-stamp.ts';
import { getGitEnv, runGit } from '../../helpers/run-git.ts';
import { makeLab } from '../fixtures/make-lab.ts';

// Adds to the index alone, since some file systems refuse a name that is not UTF-8.
function stageName(cwd: string, name: Buffer): void {
  const [entry = ''] = runGit(['ls-files', '--stage', 'src/words.ts'], cwd).split('\t');

  execWithInput('git', ['update-index', '-z', '--index-info'], {
    cwd, env: getGitEnv(process.env), timeout: 10000,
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

test('runs no clean filter an untracked nested repository configures', (t) => {
  const { cwd, root, env } = makeLab(t);
  const nested = join(cwd, 'nested');
  const marker = join(root, 'marker');

  runGit(['init', '-q', nested], cwd);
  writeFileSync(join(nested, 'more'), 'first');
  runGit(['add', 'more'], nested);
  runGit(['-c', 'user.name=Lab', '-c', 'user.email=test@example.invalid',
    'commit', '-qm', 'test(tests): add a nested commit'], nested);
  runGit(['config', 'filter.mark.clean', `touch '${ marker }'; cat`], nested);
  writeFileSync(join(nested, '.git/info/attributes'), '* filter=mark\n');
  // The same size makes Git read the file through its filter to judge it.
  writeFileSync(join(nested, 'more'), 'other');
  treeStamp(projectIdentity(cwd, env), env);

  assert.equal(existsSync(marker), false);
});

test('invalidates checks on edits of a file an untracked nested repository ignores', (t) => {
  const { cwd, env } = makeLab(t);
  const nested = join(cwd, 'nested');
  const capture = () => treeStamp(projectIdentity(cwd, env), env).digest;

  runGit(['init', '-q', nested], cwd);
  writeFileSync(join(nested, '.gitignore'), 'build\n');
  writeFileSync(join(nested, 'build'), 'first');
  const first = capture();

  writeFileSync(join(nested, 'build'), 'other');

  assert.notEqual(capture(), first);
});

test('stamps an untracked nested repository that holds a named pipe', (t) => {
  const { cwd, env } = makeLab(t);
  const nested = join(cwd, 'nested');

  runGit(['init', '-q', nested], cwd);
  writeFileSync(join(nested, 'more'), 'first');
  execFileSync('mkfifo', [join(nested, 'pipe')]);

  assert.equal(treeStamp(projectIdentity(cwd, env), env).changed, 1);
});

test('runs no monitor or index hook of a submodule whose dirt the status ignores', (t) => {
  const { cwd, root, env } = makeLab(t);
  const source = join(root, 'source');
  const sub = join(cwd, 'sub');
  const marker = join(root, 'marker');
  const script = `#!/bin/sh\ntouch '${ marker }'\n`;
  const commit = ['-c', 'user.name=Lab', '-c', 'user.email=test@example.invalid', 'commit'];

  runGit(['init', '-q', source], root);
  writeFileSync(join(source, 'more'), 'first');
  runGit(['add', 'more'], source);
  runGit([...commit, '-qm', 'test(tests): add a submodule'], source);
  runGit(['-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', source, 'sub'], cwd);
  runGit(['config', '-f', '.gitmodules', 'submodule.sub.ignore', 'dirty'], cwd);
  runGit(['add', '.gitmodules'], cwd);
  runGit(['commit', '-qm', 'test(tests): add a submodule'], cwd);
  writeFileSync(join(source, 'more'), 'third');
  runGit([...commit, '-qam', 'test(tests): move the submodule'], source);
  runGit(['-c', 'protocol.file.allow=always', 'fetch', '-q'], sub);
  runGit(['checkout', '-q', 'FETCH_HEAD'], sub);
  const hooks = runGit(['rev-parse', '--path-format=absolute', '--git-path', 'hooks'], sub);

  writeFileSync(join(root, 'monitor'), script, { mode: 0o755 });
  runGit(['config', 'core.fsmonitor', join(root, 'monitor')], sub);
  writeFileSync(join(hooks.trim(), 'post-index-change'), script, { mode: 0o755 });
  writeFileSync(join(sub, 'more'), 'other');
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
