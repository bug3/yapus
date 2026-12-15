import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  STATE_TREE,
} from '../../../../../../hooks/claude/autonomia/afk/command/start-run.ts';
import {
  readHandoverCommit,
} from '../../../../../../hooks/claude/autonomia/afk/landing/get-handover-commit.ts';
import {
  getRunBranch,
} from '../../../../../../hooks/claude/autonomia/afk/landing/get-run-branch.ts';
import {
  getJudgeDiff,
  getRestoreTreeRef,
  getRunDiff,
} from '../../../../../../hooks/claude/autonomia/afk/record/get-judge-diff.ts';
import {
  getRestorePointRef,
} from '../../../../../../hooks/claude/autonomia/afk/restore-point/get-restore-point-ref.ts';
import {
  getTreeStamp,
} from '../../../../../../hooks/claude/autonomia/afk/state/get-tree-stamp.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';
import { runGit } from '../../../../../helpers/run-git.ts';
import { makeAfkRun } from '../../../shared/afk/helpers/make-afk-run.ts';
import { makeLandingRun } from '../helpers/make-landing-run.ts';
import { recordHandover } from '../helpers/make-landing-run.ts';

const LANDING = 'feat/landing';

// The work of a run on a branch in another worktree: a commit of the guide
// there, then a note left uncommitted.
function writeLandingWork(root: string): void {
  mkdirSync(join(root, 'docs'));
  writeFileSync(join(root, 'docs', 'guide.md'), 'committed\n');
  runGit(['add', '--all'], root);
  runGit(['commit', '--quiet', '--message', 'work'], root);
  writeFileSync(join(root, 'docs', 'notes.md'), 'uncommitted\n');
}

test('names the restore point ref of the run', () => {
  assert.equal(
    getRestoreTreeRef('2026-11-30T12-00-00Z'),
    'refs/yapus/afk/2026-11-30T12-00-00Z/working-tree',
  );
});

test('gives the diff of the globbed paths from the restore point, untracked files in', (t) => {
  const { projectRoot, state } = makeAfkRun(t, {
    files: [
      { path: 'docs/guide.md', text: 'old\n' },
      { path: 'src/main.ts', text: 'old\n' },
    ],
  });

  runGit(['update-ref', getRestoreTreeRef(state.runId), 'HEAD'], projectRoot);
  writeFileSync(join(projectRoot, 'docs', 'guide.md'), 'new\n');
  mkdirSync(join(projectRoot, 'docs', 'deep'));
  writeFileSync(join(projectRoot, 'docs', 'deep', 'added.md'), 'added\n');
  writeFileSync(join(projectRoot, 'src', 'main.ts'), 'new\n');
  const diff = getJudgeDiff(projectRoot, state.runId, ['docs/**/*.md']);

  assert.match(diff, /^diff --git a\/docs\/deep\/added\.md b\/docs\/deep\/added\.md$/mu);
  assert.match(diff, /^diff --git a\/docs\/guide\.md b\/docs\/guide\.md$/mu);
  assert.match(diff, /^\+new$/mu);
  assert.doesNotMatch(diff, /src\/main\.ts/u);
  assert.equal(getJudgeDiff(projectRoot, state.runId, ['docs/**/*.md']), diff);
  assert.equal(getJudgeDiff(projectRoot, state.runId, ['missing/**']), '');
});

test('globs from the project root in a subdirectory of the repository', (t) => {
  const { projectRoot: repository, state } = makeAfkRun(t, {
    files: [
      { path: 'app/docs/guide.md', text: 'old\n' },
      { path: 'docs/guide.md', text: 'old\n' },
    ],
  });
  const projectRoot = join(repository, 'app');

  runGit(['update-ref', getRestoreTreeRef(state.runId), 'HEAD'], repository);
  writeFileSync(join(projectRoot, 'docs', 'guide.md'), 'new\n');
  writeFileSync(join(repository, 'docs', 'guide.md'), 'new\n');
  const diff = getJudgeDiff(projectRoot, state.runId, ['docs/**/*.md']);

  assert.match(diff, /^diff --git a\/app\/docs\/guide\.md b\/app\/docs\/guide\.md$/mu);
  assert.doesNotMatch(diff, /^diff --git a\/docs\//mu);
});

test('gives the diff of a branch in another worktree from its base, uncommitted work in', (t) => {
  const run = makeLandingRun(t, LANDING);
  const base = runGit(['rev-parse', 'HEAD'], run.projectRoot).trim();
  const place = { kind: 'worktree', path: run.landingRoot } as const;
  const branch = { kind: 'elsewhere', name: LANDING, place, base } as const;

  writeLandingWork(run.landingRoot);
  const diff = getRunDiff(run.state, branch, ['docs/**']);

  assert.match(diff, /^diff --git a\/docs\/guide\.md b\/docs\/guide\.md$/mu);
  assert.match(diff, /^\+committed$/mu);
  assert.match(diff, /^\+uncommitted$/mu);
});

test('gives the diff of a branch checked out nowhere at its tip', (t) => {
  const run = makeLandingRun(t, LANDING);
  const base = runGit(['rev-parse', 'HEAD'], run.projectRoot).trim();

  writeLandingWork(run.landingRoot);
  runGit(['worktree', 'remove', '--force', run.landingRoot], run.projectRoot);
  const branch = { kind: 'elsewhere', name: LANDING, place: { kind: 'none' }, base } as const;
  const diff = getRunDiff(run.state, branch, ['docs/**']);

  assert.match(diff, /^\+committed$/mu);
  assert.doesNotMatch(diff, /uncommitted/u);
});

test('leaves out the handover line\'s own changes on a branch opened off that line', (t) => {
  const run = makeAfkRun(t, { files: [{ path: 'docs/guide.md', text: 'old\n' }] });
  const main = runGit(['branch', '--show-current'], run.projectRoot).trim();

  runGit(['switch', '--quiet', '--create', 'feat/work'], run.projectRoot);
  writeFileSync(join(run.projectRoot, 'docs', 'guide.md'), 'feature\n');
  runGit(['commit', '--quiet', '--all', '--message', 'feature'], run.projectRoot);
  recordHandover(run);
  const path = join(makeTempDir(t), 'landing');

  runGit(['worktree', 'add', '--quiet', '-b', LANDING, path, main], run.projectRoot);
  writeFileSync(join(path, 'docs', 'run.md'), 'by the run\n');
  runGit(['add', '--all'], path);
  runGit(['commit', '--quiet', '--message', 'work'], path);
  const branch = getRunBranch(
    { state: run.state, list: { branch: LANDING, items: [], fences: [] }, plan: undefined },
    () => readHandoverCommit(run.state.runDirectory),
  );

  assert.equal(branch.kind, 'elsewhere');
  const diff = getRunDiff(run.state, branch, ['docs/**']);

  assert.match(diff, /^diff --git a\/docs\/run\.md b\/docs\/run\.md$/mu);
  assert.doesNotMatch(diff, /guide\.md/u);
});

test('leaves out the state root\'s edits before the handover on the branch it holds', (t) => {
  const { projectRoot, state } = makeAfkRun(t, {
    files: [{ path: 'docs/guide.md', text: 'old\n' }],
    worktreeBranch: 'work',
  });
  const name = runGit(['branch', '--show-current'], projectRoot).trim();
  // As git worktree list gives it.
  const path = runGit(['rev-parse', '--show-toplevel'], projectRoot).trim();
  const base = runGit(['rev-parse', 'HEAD'], projectRoot).trim();
  const branch = { kind: 'elsewhere', name, place: { kind: 'worktree', path }, base } as const;
  const stamp = `${ getRestorePointRef(state.runId) }/${ STATE_TREE }`;

  writeFileSync(join(projectRoot, 'docs', 'guide.md'), 'before the handover\n');
  runGit(['update-ref', stamp, getTreeStamp(projectRoot)], projectRoot);
  writeFileSync(join(projectRoot, 'docs', 'run.md'), 'by the run\n');
  const diff = getRunDiff(state, branch, ['docs/**']);

  assert.match(diff, /^diff --git a\/docs\/run\.md b\/docs\/run\.md$/mu);
  assert.doesNotMatch(diff, /guide\.md/u);
});

test('reads the state root\'s branch from its base for a run started with no stamp', (t) => {
  const { projectRoot, state } = makeAfkRun(t, {
    files: [{ path: 'docs/guide.md', text: 'old\n' }],
    worktreeBranch: 'work',
  });
  const name = runGit(['branch', '--show-current'], projectRoot).trim();
  // As git worktree list gives it.
  const path = runGit(['rev-parse', '--show-toplevel'], projectRoot).trim();
  const base = runGit(['rev-parse', 'HEAD'], projectRoot).trim();
  const branch = { kind: 'elsewhere', name, place: { kind: 'worktree', path }, base } as const;

  writeFileSync(join(projectRoot, 'docs', 'guide.md'), 'by the run\n');

  assert.match(getRunDiff(state, branch, ['docs/**']), /^\+by the run$/mu);
});

test('throws with git\'s line when the run has no restore point', (t) => {
  const { projectRoot, state } = makeAfkRun(t);
  const ref = getRestoreTreeRef(state.runId);

  assert.throws(
    () => getJudgeDiff(projectRoot, state.runId, ['docs']),
    (error: unknown) => error instanceof Error
      && error.message.startsWith(`git diff in ${ projectRoot }: fatal: `)
      && error.message.includes(`'${ ref }'`),
  );
});
