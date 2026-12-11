import { spawnSync } from 'node:child_process';
import type { RunBranch } from '../landing/get-run-branch.ts';
import { getTreeStamp } from '../state/get-tree-stamp.ts';
import type { RunState } from '../state/read-run-state.ts';

const GIT_TIMEOUT_MS = 60000;
const MAX_OUTPUT_BYTES = 64 * 1024 * 1024;
const GIT_VARIABLE_PREFIX = 'GIT_';
const BRANCHES = 'refs/heads/';

// The ref of the restore point's commit of the working tree, with every
// untracked file git does not ignore, that the handover records: the
// working-tree ref under the run's restore point ref.
export function getRestoreTreeRef(runId: string): string {
  return `refs/yapus/afk/${ runId }/working-tree`;
}

// The diff a review of a finish item judges: the item's paths, globs from
// the run's work root, from the restore point to the tree stamp of now, so an
// untracked file counts as it would once added. The same tree gives the same
// text, so its hash tells whether the paths changed since a review. A git
// command that fails throws with git's first line.
export function getJudgeDiff(
  projectRoot: string,
  runId: string,
  paths: readonly string[],
): string {
  return getTreeDiff(
    projectRoot,
    { from: getRestoreTreeRef(runId), to: getTreeStamp(projectRoot) },
    paths,
  );
}

// The diff a review of a finish item judges on the run's branch, a branch
// the repository holds: getJudgeDiff of the work root for the work root's
// own; for a branch elsewhere, the paths, globs from the work root, from the
// branch's base to the tree stamp of the worktree that has it checked out,
// uncommitted changes in, or to the branch's tip when no worktree folder has
// it. A git command that fails throws with git's first line.
export function getRunDiff(
  state: RunState,
  branch: Exclude<RunBranch, { readonly kind: 'missing' }>,
  paths: readonly string[],
): string {
  const { workRoot, runId } = state;

  if (branch.kind === 'work-root') {
    return getJudgeDiff(workRoot, runId, paths);
  }

  const { name, place, base } = branch;
  const to = place.kind === 'worktree' ? getTreeStamp(place.path) : `${ BRANCHES }${ name }`;

  return getTreeDiff(workRoot, { from: base, to }, paths);
}

// The binary diff of the paths, globs from cwd, between two trees, commits or
// refs that git reads in cwd. A git command that fails throws with git's
// first line.
export function getTreeDiff(
  cwd: string,
  trees: { readonly from: string; readonly to: string },
  paths: readonly string[],
): string {
  const args = [
    '--glob-pathspecs',
    'diff',
    '--no-color',
    '--no-ext-diff',
    '--no-textconv',
    '--binary',
    trees.from,
    trees.to,
    '--',
    ...paths,
  ];
  const kept = Object.entries(process.env)
    .filter(([name]) => !name.startsWith(GIT_VARIABLE_PREFIX));
  const run = spawnSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: Object.fromEntries(kept),
    timeout: GIT_TIMEOUT_MS,
    maxBuffer: MAX_OUTPUT_BYTES,
  });

  if (run.error !== undefined) {
    throw new Error(`git diff: ${ run.error.message }`);
  }

  if (run.status !== 0) {
    const cause = run.stderr.split('\n')[0] ?? '';

    throw new Error(`git diff in ${ cwd }: ${ cause === '' ? 'failed' : cause }`);
  }

  return run.stdout;
}
