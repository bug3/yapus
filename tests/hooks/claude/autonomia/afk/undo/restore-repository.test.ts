import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import {
  recordRestorePoint,
} from '../../../../../../hooks/shared/afk/restore/record-restore-point.ts';
import {
  getAfkDirectory,
} from '../../../../../../hooks/shared/afk/get-run-directory.ts';
import { getGit } from '../../../../../../hooks/shared/afk/restore/get-git.ts';
import {
  restoreRepository,
} from '../../../../../../hooks/shared/afk/restore/restore-repository.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';
import { runGit } from '../../../../../helpers/run-git.ts';
import { makeAfkRun } from '../../../shared/afk/helpers/make-afk-run.ts';

const PAST_A_SECOND_MS = 1100;
const FILES = [{ path: 'a.md', text: 'a\n' }, { path: '.gitignore', text: '*.log\n' }];

test('brings back a detached HEAD, an unstaged change and an ignored file as it is', (t) => {
  const root = makeAfkRun(t, { files: FILES }).projectRoot;
  const branch = read(root, ['symbolic-ref', '--short', 'HEAD']);

  runGit(['checkout', '--quiet', '--detach'], root);
  writeFileSync(join(root, 'a.md'), 'unstaged\n');

  const target = recordRestorePoint(root, 'refs/yapus/afk/run');
  const head = read(root, ['rev-parse', 'HEAD']);

  runGit(['checkout', '--quiet', '-f', branch], root);
  runGit(['commit', '--quiet', '--allow-empty', '--message', 'later'], root);
  writeFileSync(join(root, 'run.log'), 'run\n');
  restoreRepository(getGit(root), target);

  assert.deepEqual(
    [
      read(root, ['rev-parse', 'HEAD']),
      read(root, ['rev-parse', '--abbrev-ref', 'HEAD']),
      runGit(['status', '--porcelain', '--ignored'], root),
      readFileSync(join(root, 'run.log'), 'utf8'),
    ],
    [head, 'HEAD', ' M a.md\n!! .yapus/\n!! run.log\n', 'run\n'],
  );
});

test('leaves the directory of runs when its ignore file is gone', (t) => {
  const run = makeAfkRun(t, { files: FILES });
  const root = run.projectRoot;
  const target = recordRestorePoint(root, 'refs/yapus/afk/run');
  const record = join(run.state.runDirectory, 'record.jsonl');

  writeFileSync(record, '{}\n');
  rmSync(join(root, '.yapus', 'afk', '.gitignore'));
  restoreRepository(getGit(root), target);

  assert.equal(existsSync(record), true);
});

test('keeps the run when the directory of runs links inside the project', (t) => {
  const run = makeAfkRun(t, { files: FILES });
  const root = run.projectRoot;
  const target = recordRestorePoint(root, 'refs/yapus/afk/run');
  const record = join(run.state.runDirectory, 'record.jsonl');
  const store = join(root, 'store');

  writeFileSync(record, '{}\n');
  rmSync(join(getAfkDirectory(root), '.gitignore'));
  mkdirSync(store);
  renameSync(getAfkDirectory(root), join(store, 'afk'));
  symlinkSync(join(store, 'afk'), getAfkDirectory(root));
  restoreRepository(getGit(root), target, getAfkDirectory(root));

  assert.equal(readFileSync(record, 'utf8'), '{}\n');
});

test('brings back a file changed in the second the index was written', (t) => {
  const root = makeAfkRun(t, { files: FILES }).projectRoot;
  const target = recordRestorePoint(root, 'refs/yapus/afk/run');

  writeFileSync(join(root, 'a.md'), 'a\n');
  runGit(['add', 'a.md'], root);
  writeFileSync(join(root, 'a.md'), 'z\n');
  // The copy of the index is made in a later second than the index.
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, PAST_A_SECOND_MS);
  restoreRepository(getGit(root), target);

  assert.equal(readFileSync(join(root, 'a.md'), 'utf8'), 'a\n');
});

test('keeps the files the handover\'s rules ignore when the run dropped the rule', (t) => {
  const root = makeAfkRun(t, { files: [{ path: '.gitignore', text: '*.env\n' }] }).projectRoot;

  mkdirSync(join(root, 'config'));
  writeFileSync(join(root, 'config', '.env'), 'unstaged\n');
  writeFileSync(join(root, 'keys.env'), 'staged\n');

  const target = recordRestorePoint(root, 'refs/yapus/afk/run');

  writeFileSync(join(root, '.gitignore'), '');
  runGit(['add', 'keys.env'], root);
  writeFileSync(join(root, 'created.env'), 'run\n');
  // git's cwd lies below the repository's top.
  restoreRepository(getGit(join(root, 'config')), target);

  assert.deepEqual(
    [
      readFileSync(join(root, 'config', '.env'), 'utf8'),
      readFileSync(join(root, 'keys.env'), 'utf8'),
      readFileSync(join(root, '.gitignore'), 'utf8'),
      runGit(['status', '--porcelain'], root),
    ],
    ['unstaged\n', 'staged\n', '*.env\n', ''],
  );
});

test('restores a worktree whose run lies outside it and keeps the worktree\'s runs', (t) => {
  const run = makeAfkRun(t, { files: FILES, worktreeBranch: 'feat/afk-work' });
  const work = run.workRoot;
  const target = recordRestorePoint(work, 'refs/yapus/afk/run');
  const record = join(getAfkDirectory(work), '2026-12', '10T09-00-00Z_s1', 'record.jsonl');

  mkdirSync(join(record, '..'), { recursive: true });
  writeFileSync(record, '{}\n');
  writeFileSync(join(work, 'a.md'), 'run\n');
  writeFileSync(join(work, 'new.md'), 'run\n');
  restoreRepository(getGit(work), target, getAfkDirectory(run.projectRoot));

  assert.deepEqual(
    [
      readFileSync(join(work, 'a.md'), 'utf8'),
      existsSync(join(work, 'new.md')),
      existsSync(record),
      existsSync(run.state.runDirectory),
    ],
    ['a\n', false, true, true],
  );
});

test('restores a checkout whose run lies in a worktree nested in it', (t) => {
  const root = makeAfkRun(t, { files: FILES }).projectRoot;
  const nested = join(root, 'nested');

  runGit(['worktree', 'add', '--quiet', '-b', 'feat/nested', nested], root);

  const target = recordRestorePoint(root, 'refs/yapus/afk/run');
  const record = join(getAfkDirectory(nested), '2026-12', '10T09-00-00Z_s1', 'record.jsonl');

  mkdirSync(join(record, '..'), { recursive: true });
  writeFileSync(record, '{}\n');
  writeFileSync(join(root, 'a.md'), 'run\n');
  restoreRepository(getGit(root), target, getAfkDirectory(nested));

  assert.deepEqual(
    [readFileSync(join(root, 'a.md'), 'utf8'), existsSync(record)],
    ['a\n', true],
  );
});

test('detaches another work tree at its commit when it moves its branch back', (t) => {
  const root = makeAfkRun(t, { files: FILES }).projectRoot;
  const other = addWorkTree(t, root, 'feat/landing');
  const target = recordRestorePoint(root, 'refs/yapus/afk/run');
  const handover = read(root, ['rev-parse', 'feat/landing']);
  const tip = commitWork(other);
  const detached = restoreRepository(getGit(root), target);

  assert.deepEqual(
    [
      detached,
      read(root, ['rev-parse', 'feat/landing']),
      read(other, ['rev-parse', 'HEAD']),
      read(other, ['rev-parse', '--abbrev-ref', 'HEAD']),
      runGit(['status', '--porcelain'], other),
    ],
    [[{ path: other, branch: 'feat/landing' }], handover, tip, 'HEAD', ''],
  );
});

test('detaches another work tree at its commit when it deletes its branch', (t) => {
  const root = makeAfkRun(t, { files: FILES }).projectRoot;
  const target = recordRestorePoint(root, 'refs/yapus/afk/run');
  const other = addWorkTree(t, root, 'feat/fresh');
  const tip = commitWork(other);
  const detached = restoreRepository(getGit(root), target);

  assert.deepEqual(
    [
      detached,
      read(root, ['for-each-ref', 'refs/heads/feat/fresh']),
      read(other, ['rev-parse', 'HEAD']),
      read(other, ['rev-parse', '--abbrev-ref', 'HEAD']),
      runGit(['status', '--porcelain'], other),
    ],
    [[{ path: other, branch: 'feat/fresh' }], '', tip, 'HEAD', ''],
  );
});

test('leaves another work tree on a branch it does not move', (t) => {
  const root = makeAfkRun(t, { files: FILES }).projectRoot;
  const other = addWorkTree(t, root, 'feat/landing');
  const target = recordRestorePoint(root, 'refs/yapus/afk/run');

  runGit(['commit', '--quiet', '--allow-empty', '--message', 'later'], root);

  const detached = restoreRepository(getGit(root), target);

  assert.deepEqual(
    [detached, read(other, ['rev-parse', '--abbrev-ref', 'HEAD'])],
    [[], 'feat/landing'],
  );
});

test('moves a branch back when the directory of its work tree is gone', (t) => {
  const root = makeAfkRun(t, { files: FILES }).projectRoot;
  const other = addWorkTree(t, root, 'feat/landing');
  const target = recordRestorePoint(root, 'refs/yapus/afk/run');
  const handover = read(root, ['rev-parse', 'feat/landing']);

  commitWork(other);
  rmSync(other, { recursive: true });

  const detached = restoreRepository(getGit(root), target);

  assert.deepEqual([detached, read(root, ['rev-parse', 'feat/landing'])], [[], handover]);
});

test('leaves the checkout above a directory that is a work tree no more', (t) => {
  const run = makeAfkRun(t, { files: FILES, worktreeBranch: 'feat/afk-work' });
  const main = read(run.projectRoot, ['rev-parse', '--abbrev-ref', 'HEAD']);
  const nested = join(run.projectRoot, 'nested');

  runGit(['worktree', 'add', '--quiet', '-b', 'feat/landing', nested], run.projectRoot);

  const target = recordRestorePoint(run.workRoot, 'refs/yapus/afk/run');

  commitWork(nested);
  rmSync(join(nested, '.git'));

  const detached = restoreRepository(getGit(run.workRoot), target);

  assert.deepEqual(
    [detached, read(run.projectRoot, ['rev-parse', '--abbrev-ref', 'HEAD'])],
    [[], main],
  );
});

test('leaves a directory that holds another repository and moves the branch back', (t) => {
  const root = makeAfkRun(t, { files: FILES }).projectRoot;
  const other = addWorkTree(t, root, 'feat/landing');
  const target = recordRestorePoint(root, 'refs/yapus/afk/run');
  const handover = read(root, ['rev-parse', 'feat/landing']);

  commitWork(other);
  rmSync(other, { recursive: true });
  runGit(['init', '--quiet', other], root);

  const detached = restoreRepository(getGit(root), target);

  assert.deepEqual([detached, read(root, ['rev-parse', 'feat/landing'])], [[], handover]);
});

test('leaves another work tree on its branch when the branch is unborn there', (t) => {
  const root = makeAfkRun(t, { files: FILES }).projectRoot;
  const other = addWorkTree(t, root, 'feat/landing');
  const target = recordRestorePoint(root, 'refs/yapus/afk/run');

  runGit(['update-ref', '-d', 'refs/heads/feat/landing'], root);

  const detached = restoreRepository(getGit(root), target);

  assert.deepEqual(
    [detached, read(other, ['symbolic-ref', 'HEAD'])],
    [[], 'refs/heads/feat/landing'],
  );
});

test('keeps its own linked work tree out of the detached ones', (t) => {
  const work = makeAfkRun(t, { files: FILES, worktreeBranch: 'feat/afk-work' }).workRoot;
  const target = recordRestorePoint(work, 'refs/yapus/afk/run');

  commitWork(work);

  const detached = restoreRepository(getGit(work), target);

  assert.deepEqual(
    [detached, read(work, ['rev-parse', '--abbrev-ref', 'HEAD'])],
    [[], 'feat/afk-work'],
  );
});

// A linked work tree of root on a new branch, outside root, by its real path,
// as git lists it.
function addWorkTree(t: TestContext, root: string, branch: string): string {
  const path = join(realpathSync(makeTempDir(t)), 'other');

  runGit(['worktree', 'add', '--quiet', '-b', branch, path], root);

  return path;
}

// A commit on the work tree's branch, as the run makes it, by its id.
function commitWork(workTree: string): string {
  writeFileSync(join(workTree, 'a.md'), 'run\n');
  runGit(['commit', '--quiet', '--all', '--message', 'work'], workTree);

  return read(workTree, ['rev-parse', 'HEAD']);
}

function read(root: string, args: readonly string[]): string {
  return runGit(args, root).trim();
}
