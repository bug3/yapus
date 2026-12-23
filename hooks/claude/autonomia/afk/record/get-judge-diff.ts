import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { runGit } from '../../../../shared/git/run-git.ts';
import { STATE_TREE } from '../command/start-run.ts';
import type { RunBranch } from '../landing/get-run-branch.ts';
import { getRestorePointRef } from '../restore-point/get-restore-point-ref.ts';
import { getTreeStamp } from '../../../../shared/afk/restore/get-tree-stamp.ts';
import type { RunState } from '../../../shared/afk/state/read-run-state.ts';

const GIT_TIMEOUT_MS = 60000;
const MAX_OUTPUT_BYTES = 64 * 1024 * 1024;
const GIT_VARIABLE_PREFIX = 'GIT_';
const BRANCHES = 'refs/heads/';

// A branch the repository holds outside the run's work root.
type LandingBranch = Extract<RunBranch, { readonly kind: 'elsewhere' }>;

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
// tree getLandingFrom gives to the tree stamp of the worktree that has it
// checked out, uncommitted changes in, or to the branch's tip when no
// worktree folder has it. A git command that fails throws an error that
// names it.
export function getRunDiff(
  state: RunState,
  branch: Exclude<RunBranch, { readonly kind: 'missing' }>,
  paths: readonly string[],
): string {
  const { workRoot, runId } = state;

  if (branch.kind === 'work-root') {
    return getJudgeDiff(workRoot, runId, paths);
  }

  const { name, place } = branch;
  const stateRoot = state.projectRoot === workRoot
    ? undefined
    : { root: state.projectRoot, restorePrefix: `${ getRestorePointRef(runId) }/` };
  const from = getLandingFrom(branch, stateRoot);
  const to = place.kind === 'worktree' ? getTreeStamp(place.path) : `${ BRANCHES }${ name }`;

  return getTreeDiff(workRoot, { from, to }, paths);
}

// The tree the run's work on a branch outside its work root counts from: in
// a run whose state root, the directory the session was opened in, differs
// from its work root, for the branch the state root's checkout has checked
// out, the tree stamp the start recorded of that checkout under the restore
// point's refs, so the person's changes there before the handover stay out;
// else, and for a run started with no such stamp, the branch's base. Reads by
// git in the state root; a git command that fails throws an error that names
// it, and a worktree folder gone meanwhile throws Node's error.
export function getLandingFrom(
  branch: LandingBranch,
  stateRoot: { readonly root: string; readonly restorePrefix: string } | undefined,
): string {
  const { place, base } = branch;

  if (stateRoot === undefined || place.kind !== 'worktree') {
    return base;
  }

  const top = readGit(stateRoot.root, ['rev-parse', '--show-toplevel']).trim();

  if (realpathSync(top) !== realpathSync(place.path)) {
    return base;
  }

  const stamp = `${ stateRoot.restorePrefix }${ STATE_TREE }`;
  const verify = runGit(
    ['rev-parse', '--verify', '--quiet', `${ stamp }^{tree}`],
    stateRoot.root,
    process.env,
  );

  return verify.status === 0 ? stamp : base;
}

// The stdout of git run in cwd; a git command that fails throws.
function readGit(cwd: string, args: readonly string[]): string {
  const run = runGit(args, cwd, process.env);

  if (run.status !== 0) {
    throw new Error(`git ${ args.join(' ') } in ${ cwd }: exit ${ String(run.status) }`);
  }

  return run.stdout;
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
    // See hooks/shared/git/run-git.ts.
    stdio: ['ignore', 'pipe', 'pipe'],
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
