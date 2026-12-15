import assert from 'node:assert/strict';
import { realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  readHandoverCommit,
} from '../../../../../../hooks/claude/autonomia/afk/landing/get-handover-commit.ts';
import {
  getRunBranch,
} from '../../../../../../hooks/claude/autonomia/afk/landing/get-run-branch.ts';
import type {
  FinishList,
} from '../../../../../../hooks/claude/shared/afk/state/finish-limits.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';
import { runGit } from '../../../../../helpers/run-git.ts';
import { getRunState, makeAfkRun, SESSION_ID } from '../../../shared/afk/helpers/make-afk-run.ts';
import {
  addLandingWorktree,
  makeLandingRun,
  recordHandover,
} from '../helpers/make-landing-run.ts';

const LANDING = 'feat/landing';
const MASTER_PLAN = {
  plan: '2026-12/work',
  text: '# Plan: work\n\n## Sub-plans\n\n| Id | Branch |\n|---|---|\n| SP1 | `feat/landing` |\n',
  criteria: [],
};

// A handover commit that must not be read.
function readNoHandover(): string {
  return assert.fail('the handover commit was read');
}

function listNaming(branch: string): FinishList {
  return { branch, items: [], fences: [] };
}

test('reads the work root with no git run when the list names no branch', (t) => {
  const missing = join(makeTempDir(t), 'missing');
  const state = getRunState(missing, SESSION_ID, new Date().toISOString());
  const list = { items: [], fences: [] };

  assert.deepEqual(getRunBranch({ state, list, plan: undefined }, readNoHandover), {
    kind: 'work-root',
  });
});

test('reads the work root for a named branch the work root has checked out', (t) => {
  const run = makeAfkRun(t, { worktreeBranch: 'feat/root' });

  recordHandover(run);

  assert.deepEqual(
    getRunBranch(
      { state: run.state, list: listNaming('feat/root'), plan: undefined },
      readNoHandover,
    ),
    { kind: 'work-root' },
  );
});

test('reads a branch of another worktree from its copy at the handover', (t) => {
  const run = makeAfkRun(t);
  const path = addLandingWorktree(t, run, LANDING);

  recordHandover(run);

  assert.deepEqual(
    getRunBranch({ state: run.state, list: listNaming(LANDING), plan: undefined }, readNoHandover),
    {
      kind: 'elsewhere',
      name: LANDING,
      place: { kind: 'worktree', path },
      base: `refs/yapus/afk/${ run.state.runId }/heads/${ LANDING }`,
    },
  );
});

test('reads a branch opened after the handover from the handover commit', (t) => {
  const run = makeLandingRun(t, LANDING);
  const handover = runGit(['rev-parse', 'HEAD'], run.projectRoot).trim();
  const path = run.landingRoot;

  runGit(['commit', '--quiet', '--allow-empty', '--message', 'work'], path);

  assert.deepEqual(
    getRunBranch(
      { state: run.state, list: listNaming(LANDING), plan: undefined },
      () => readHandoverCommit(run.state.runDirectory),
    ),
    { kind: 'elsewhere', name: LANDING, place: { kind: 'worktree', path }, base: handover },
  );
});

test('reads a branch opened after the handover off its line from the commit both share', (t) => {
  const run = makeAfkRun(t, { files: [{ path: 'docs/guide.md', text: 'old\n' }] });
  const main = runGit(['branch', '--show-current'], run.projectRoot).trim();
  const fork = runGit(['rev-parse', 'HEAD'], run.projectRoot).trim();

  runGit(['switch', '--quiet', '--create', 'feat/work'], run.projectRoot);
  writeFileSync(join(run.projectRoot, 'docs', 'guide.md'), 'feature\n');
  runGit(['commit', '--quiet', '--all', '--message', 'feature'], run.projectRoot);
  recordHandover(run);
  const path = join(makeTempDir(t), 'landing');

  runGit(['worktree', 'add', '--quiet', '-b', LANDING, path, main], run.projectRoot);
  runGit(['commit', '--quiet', '--allow-empty', '--message', 'work'], path);

  assert.deepEqual(
    getRunBranch(
      { state: run.state, list: listNaming(LANDING), plan: undefined },
      () => readHandoverCommit(run.state.runDirectory),
    ),
    {
      kind: 'elsewhere',
      name: LANDING,
      place: { kind: 'worktree', path: realpathSync(path) },
      base: fork,
    },
  );
});

test('places a named branch no worktree has checked out nowhere', (t) => {
  const run = makeAfkRun(t);

  runGit(['branch', LANDING], run.projectRoot);
  recordHandover(run);

  assert.deepEqual(
    getRunBranch({ state: run.state, list: listNaming(LANDING), plan: undefined }, readNoHandover),
    {
      kind: 'elsewhere',
      name: LANDING,
      place: { kind: 'none' },
      base: `refs/yapus/afk/${ run.state.runId }/heads/${ LANDING }`,
    },
  );
});

test('reads a named branch the repository does not hold as missing', (t) => {
  const run = makeAfkRun(t);

  recordHandover(run);

  assert.deepEqual(
    getRunBranch(
      { state: run.state, list: listNaming('feat/absent'), plan: undefined },
      readNoHandover,
    ),
    { kind: 'missing', name: 'feat/absent' },
  );
});

test('reads a named branch that differs from a branch only in letter case as missing', (t) => {
  const run = makeAfkRun(t);

  runGit(['branch', LANDING], run.projectRoot);
  recordHandover(run);

  assert.deepEqual(
    getRunBranch(
      { state: run.state, list: listNaming('Feat/Landing'), plan: undefined },
      readNoHandover,
    ),
    { kind: 'missing', name: 'Feat/Landing' },
  );
});

test('reads the work root of a master plan\'s run naming a branch of another worktree', (t) => {
  const run = makeLandingRun(t, LANDING);

  runGit(['commit', '--quiet', '--allow-empty', '--message', 'work'], run.landingRoot);

  assert.deepEqual(
    getRunBranch(
      { state: run.state, list: listNaming(LANDING), plan: MASTER_PLAN },
      readNoHandover,
    ),
    { kind: 'work-root' },
  );
});
