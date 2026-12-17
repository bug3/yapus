import { isAbsolute, join, matchesGlob, relative, sep } from 'node:path';
import { runGit } from '../../../../shared/git/run-git.ts';
import { STATE_TREE } from '../command/start-run.ts';
import type { RunBranch } from '../landing/get-run-branch.ts';
import { getLandingFrom } from '../record/get-judge-diff.ts';
import type { Fence } from '../../../../shared/afk/finish-limits.ts';
import { getTreeStamp } from '../../../../shared/afk/restore/get-tree-stamp.ts';

// A fence that names no path, so nothing was checked, or a checked one with
// the paths under it git shows changed since the restore point and the paths
// under it the guard backed up before a delete or an overwrite, those of the
// work root relative to it, then those of a state root that differs by
// absolute path, then those of a named branch outside the work root, each
// path once. Git shows no file it ignores, which the restore point leaves
// out.
export type FenceChange =
  | { readonly kind: 'unchecked'; readonly fence: Fence }
  | {
    readonly kind: 'checked';
    readonly fence: Fence;
    readonly changed: readonly string[];
    readonly backedUp: readonly string[];
  };

// Where to look for changes since the restore point: the run's work root, the
// restore point's working tree, the absolute paths of the files the guard
// backed up, in a run whose work root is another work tree, the state root
// and, in a run whose finish.json names a branch outside its work root, that
// branch.
export interface ChangeSources {
  readonly projectRoot: string;
  readonly workTree: string;
  readonly backups: readonly string[];
  readonly stateRoot?: StateRoot;
  readonly landing?: LandingBranch;
}

// The branch finish.json names outside the run's work root, as getRunBranch
// gives it.
export type LandingBranch = Extract<RunBranch, { readonly kind: 'elsewhere' }>;

// The run's state root, the directory the session was opened in, with the
// prefix of the restore point's refs, under which the start recorded the
// tree stamp of the state root's checkout.
export interface StateRoot {
  readonly root: string;
  readonly restorePrefix: string;
}

// The paths of one checkout relative to its root, changed and backed up.
interface CheckoutPaths {
  readonly changed: readonly string[];
  readonly backedUp: readonly string[];
}

// The paths changed on the named branch, relative to the work root, and the
// directory they show under: the landing worktree's own for a worktree,
// none for a branch read at its tip, so they show relative.
interface LandingPaths {
  readonly root: string;
  readonly changed: readonly string[];
}

const TRAILING_SLASHES = /\/+$/u;
const PARENT = '..';
const NO_PATHS: CheckoutPaths = { changed: [], backedUp: [] };
const NO_LANDING: LandingPaths = { root: '', changed: [] };
const BRANCHES = 'refs/heads/';

// For each fence, the paths that match one of its globs, a glob that names a
// directory covering every path under it: those of the tree stamp of the
// project now that differ from the restore point's working tree, added,
// changed or deleted, and those of the backups inside the project. In a run
// whose state root differs, the same of the state root's checkout follow by
// absolute path: its backups outside the work root and its changes against
// the tree stamp the start recorded of it, else, for a run started without
// one, against its HEAD. In a run whose finish.json names a branch outside
// the work root, the paths changed on it follow: between the tree
// getLandingFrom gives, its base unless the state root's checkout has it, and
// the tree stamp of the worktree that has it checked out, by absolute path
// under that worktree, or its tip when no worktree folder has it, relative to
// the work root.
export function getFenceChanges(
  fences: readonly Fence[],
  sources: ChangeSources,
): FenceChange[] {
  if (fences.length === 0) {
    return [];
  }

  const work = {
    changed: getChangedPaths(sources.projectRoot, sources.workTree),
    backedUp: getBackedUpPaths(sources.projectRoot, sources.backups),
  };
  const state = sources.stateRoot === undefined
    ? NO_PATHS
    : getStateRootPaths(sources.stateRoot, sources);
  const stateRoot = sources.stateRoot?.root ?? '';
  const landing = sources.landing === undefined
    ? NO_LANDING
    : getLandingPaths(sources, sources.landing);

  return fences.map((fence): FenceChange => {
    if (fence.paths.length === 0) {
      return { kind: 'unchecked', fence };
    }

    const isFenced = (path: string): boolean => fence.paths.some((glob) => isUnder(path, glob));
    const inRoot = (root: string, paths: readonly string[]): string[] => paths
      .filter(isFenced)
      .map((path) => join(root, path));

    return {
      kind: 'checked',
      fence,
      // A path changed in the work root and on a branch read at its tip
      // reads the same.
      changed: [...new Set([
        ...work.changed.filter(isFenced),
        ...inRoot(stateRoot, state.changed),
        ...inRoot(landing.root, landing.changed),
      ])],
      backedUp: [...work.backedUp.filter(isFenced), ...inRoot(stateRoot, state.backedUp)],
    };
  });
}

// The state root's changed paths against its tree stamp at the start, else
// against its HEAD, and its backed-up paths outside the work root, each
// relative to the state root.
function getStateRootPaths(state: StateRoot, sources: ChangeSources): CheckoutPaths {
  const outside = sources.backups
    .filter((original) => isOutside(relative(sources.projectRoot, original)));
  const stamp = `${ state.restorePrefix }${ STATE_TREE }`;
  const verify = runGit(
    ['rev-parse', '--verify', '--quiet', `${ stamp }^{tree}`],
    state.root,
    process.env,
  );

  return {
    changed: getChangedPaths(state.root, verify.status === 0 ? stamp : 'HEAD'),
    backedUp: getBackedUpPaths(state.root, outside),
  };
}

// The paths changed on the named branch between the two trees its review
// diff reads: the tree getLandingFrom gives, and the tree stamp of the
// worktree that has it checked out, under the project's directory in that
// worktree, or its tip.
function getLandingPaths(sources: ChangeSources, landing: LandingBranch): LandingPaths {
  const { projectRoot } = sources;
  const { place } = landing;
  const from = getLandingFrom(landing, sources.stateRoot);

  if (place.kind !== 'worktree') {
    return {
      root: '',
      changed: getTreePaths(projectRoot, { from, to: `${ BRANCHES }${ landing.name }` }),
    };
  }

  const prefix = getGitOutput(projectRoot, ['rev-parse', '--show-prefix']).trim();

  return {
    root: join(place.path, prefix),
    changed: getTreePaths(projectRoot, { from, to: getTreeStamp(place.path) }),
  };
}

// The changed paths inside the project, relative to its root, as the fence
// globs are, where the project is a subdirectory of its repository too.
function getChangedPaths(projectRoot: string, base: string): string[] {
  return getTreePaths(projectRoot, { from: base, to: getTreeStamp(projectRoot) });
}

// The paths inside the project that differ between two trees, relative to its
// root.
function getTreePaths(
  projectRoot: string,
  trees: { readonly from: string; readonly to: string },
): string[] {
  const args = [
    'diff-tree', '-r', '-z', '--name-only', '--no-renames', '--relative', trees.from, trees.to,
  ];

  return getGitOutput(projectRoot, args).split('\0').filter((path) => path !== '');
}

// The stdout of git run in cwd; a git command that fails throws.
function getGitOutput(cwd: string, args: readonly string[]): string {
  const run = runGit(args, cwd, process.env);

  if (run.status !== 0) {
    throw new Error(`git ${ args.join(' ') } in ${ cwd }: exit ${ String(run.status) }`);
  }

  return run.stdout;
}

// The backed-up paths inside the project, relative to its root, once each and
// sorted.
function getBackedUpPaths(projectRoot: string, backups: readonly string[]): string[] {
  return [...new Set(backups
    .map((original) => relative(projectRoot, original))
    .filter((path) => path !== '' && !isOutside(path)))]
    .sort();
}

// Whether a path relative to a root lies outside it.
function isOutside(path: string): boolean {
  return isAbsolute(path) || path === PARENT || path.startsWith(`${ PARENT }${ sep }`);
}

function isUnder(path: string, glob: string): boolean {
  const pattern = glob.replace(TRAILING_SLASHES, '');

  return matchesGlob(path, pattern) || matchesGlob(path, `${ pattern }/**`);
}
