import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { type TestContext, test } from 'node:test';
import {
  listMovedBranches,
} from '../../../../../../hooks/claude/autonomia/afk/landing/list-moved-branches.ts';
import { runGit } from '../../../../../helpers/run-git.ts';
import { type AfkRun, makeAfkRun } from '../../../shared/afk/helpers/make-afk-run.ts';
import { addLandingWorktree, recordHandover } from '../helpers/make-landing-run.ts';

const LANDING = 'feat/landing';
const OLD = 'feat/old';

test('lists a branch opened after the handover in a worktree with its commits since', (t) => {
  const run = makeHandedRun(t);
  const handover = getHead(run);
  const path = addLandingWorktree(t, run, LANDING);

  commitIn(path, 'a');
  commitIn(path, 'b');

  assert.deepEqual(listMoved(run, handover), [
    { name: LANDING, place: { kind: 'worktree', path }, commits: 2 },
  ]);
});

test('counts the commits of a branch checked out nowhere from its tip at the handover', (t) => {
  const run = makeAfkRun(t);
  const handover = getHead(run);

  runGit(['branch', '--move', 'main'], run.projectRoot);
  runGit(['branch', OLD], run.projectRoot);
  commitOn(run, OLD);
  recordHandover(run);
  commitOn(run, OLD);

  assert.deepEqual(listMoved(run, handover), [
    { name: OLD, place: { kind: 'none' }, commits: 1 },
  ]);
});

test('leaves out a branch whose tip is its tip at the handover', (t) => {
  const run = makeAfkRun(t);

  runGit(['branch', '--move', 'main'], run.projectRoot);
  runGit(['branch', OLD], run.projectRoot);
  recordHandover(run);

  assert.deepEqual(listMoved(run, getHead(run)), []);
});

test('leaves out the work root\'s own branch when it moved', (t) => {
  const run = makeHandedRun(t);
  const handover = getHead(run);

  commitIn(run.projectRoot, 'root');

  assert.deepEqual(listMoved(run, handover), []);
});

test('places a branch whose locked worktree folder is gone in that worktree', (t) => {
  const run = makeHandedRun(t);
  const handover = getHead(run);
  const path = addLandingWorktree(t, run, LANDING);

  commitIn(path, 'a');
  runGit(['worktree', 'lock', path], run.projectRoot);
  rmSync(path, { recursive: true, force: true });

  assert.deepEqual(listMoved(run, handover), [
    { name: LANDING, place: { kind: 'locked', path }, commits: 1 },
  ]);
});

// A run of makeAfkRun on main, handed over.
function makeHandedRun(t: TestContext): AfkRun {
  const run = makeAfkRun(t);

  runGit(['branch', '--move', 'main'], run.projectRoot);
  recordHandover(run);

  return run;
}

function listMoved(run: AfkRun, handover: string): ReturnType<typeof listMovedBranches> {
  return listMovedBranches(
    run.state,
    { commit: handover, rootBranch: 'main' },
    process.env,
  );
}

function getHead(run: AfkRun): string {
  return runGit(['rev-parse', 'HEAD'], run.projectRoot).trim();
}

function commitIn(root: string, message: string): void {
  runGit(['commit', '--quiet', '--allow-empty', '--message', message], root);
}

// Moves the branch by one empty commit, with no checkout.
function commitOn(run: AfkRun, branch: string): void {
  const root = run.projectRoot;
  const ref = `refs/heads/${ branch }`;
  const commit = runGit(['commit-tree', `${ ref }^{tree}`, '-p', ref, '-m', 'moved'], root);

  runGit(['update-ref', ref, commit.trim()], root);
}
