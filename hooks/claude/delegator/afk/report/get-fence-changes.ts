import { isAbsolute, join, matchesGlob, relative, sep } from 'node:path';
import { runGit } from '../../../../shared/git/run-git.ts';
import { STATE_TREE } from '../command/start-run.ts';
import type { Fence } from '../state/finish-limits.ts';
import { getTreeStamp } from '../state/get-tree-stamp.ts';

// A fence that names no path, so nothing was checked, or a checked one with
// the paths under it git shows changed since the restore point and the paths
// under it the guard backed up before a delete or an overwrite, those of the
// work root relative to it, then those of a state root that differs by
// absolute path. Git shows no file it ignores, which the restore point leaves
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
// backed up and, in a run whose work root is another work tree, the state
// root.
export interface ChangeSources {
  readonly projectRoot: string;
  readonly workTree: string;
  readonly backups: readonly string[];
  readonly stateRoot?: StateRoot;
}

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

const TRAILING_SLASHES = /\/+$/u;
const PARENT = '..';
const NO_PATHS: CheckoutPaths = { changed: [], backedUp: [] };

// For each fence, the paths that match one of its globs, a glob that names a
// directory covering every path under it: those of the tree stamp of the
// project now that differ from the restore point's working tree, added,
// changed or deleted, and those of the backups inside the project. In a run
// whose state root differs, the same of the state root's checkout follow by
// absolute path: its backups outside the work root and its changes against
// the tree stamp the start recorded of it, else, for a run started without
// one, against its HEAD.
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

  return fences.map((fence): FenceChange => {
    if (fence.paths.length === 0) {
      return { kind: 'unchecked', fence };
    }

    const isFenced = (path: string): boolean => fence.paths.some((glob) => isUnder(path, glob));
    const inStateRoot = (paths: readonly string[]): string[] => paths
      .filter(isFenced)
      .map((path) => join(stateRoot, path));

    return {
      kind: 'checked',
      fence,
      changed: [...work.changed.filter(isFenced), ...inStateRoot(state.changed)],
      backedUp: [...work.backedUp.filter(isFenced), ...inStateRoot(state.backedUp)],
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

// The changed paths inside the project, relative to its root, as the fence
// globs are, where the project is a subdirectory of its repository too.
function getChangedPaths(projectRoot: string, base: string): string[] {
  const stamp = getTreeStamp(projectRoot);
  const args = [
    'diff-tree', '-r', '-z', '--name-only', '--no-renames', '--relative', base, stamp,
  ];
  const run = runGit(args, projectRoot, process.env);

  if (run.status !== 0) {
    throw new Error(`git ${ args.join(' ') } in ${ projectRoot }: exit ${ String(run.status) }`);
  }

  return run.stdout.split('\0').filter((path) => path !== '');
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
