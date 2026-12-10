import { isAbsolute, matchesGlob, relative, sep } from 'node:path';
import { runGit } from '../../../../shared/git/run-git.ts';
import type { Fence } from '../state/finish-limits.ts';
import { getTreeStamp } from '../state/get-tree-stamp.ts';

// A fence that names no path, so nothing was checked, or a checked one with
// the paths under it git shows changed since the restore point and the paths
// under it the guard backed up before a delete or an overwrite. Git shows no
// file it ignores, which the restore point leaves out.
export type FenceChange =
  | { readonly kind: 'unchecked'; readonly fence: Fence }
  | {
    readonly kind: 'checked';
    readonly fence: Fence;
    readonly changed: readonly string[];
    readonly backedUp: readonly string[];
  };

// Where to look for changes since the restore point: the run's work root, the
// restore point's working tree, and the absolute paths of the files the guard
// backed up.
export interface ChangeSources {
  readonly projectRoot: string;
  readonly workTree: string;
  readonly backups: readonly string[];
}

const TRAILING_SLASHES = /\/+$/u;
const PARENT = '..';

// For each fence, the paths that match one of its globs, a glob that names a
// directory covering every path under it: those of the tree stamp of the
// project now that differ from the restore point's working tree, added,
// changed or deleted, and those of the backups inside the project.
export function getFenceChanges(
  fences: readonly Fence[],
  sources: ChangeSources,
): FenceChange[] {
  if (fences.length === 0) {
    return [];
  }

  const changed = getChangedPaths(sources.projectRoot, sources.workTree);
  const backedUp = [...new Set(getBackedUpPaths(sources.projectRoot, sources.backups))].sort();

  return fences.map((fence): FenceChange => {
    if (fence.paths.length === 0) {
      return { kind: 'unchecked', fence };
    }

    const isFenced = (path: string): boolean => fence.paths.some((glob) => isUnder(path, glob));

    return {
      kind: 'checked',
      fence,
      changed: changed.filter(isFenced),
      backedUp: backedUp.filter(isFenced),
    };
  });
}

// The changed paths inside the project, relative to its root, as the fence
// globs are, where the project is a subdirectory of its repository too.
function getChangedPaths(projectRoot: string, workTree: string): string[] {
  const stamp = getTreeStamp(projectRoot);
  const args = [
    'diff-tree', '-r', '-z', '--name-only', '--no-renames', '--relative', workTree, stamp,
  ];
  const run = runGit(args, projectRoot, process.env);

  if (run.status !== 0) {
    throw new Error(`git ${ args.join(' ') } in ${ projectRoot }: exit ${ String(run.status) }`);
  }

  return run.stdout.split('\0').filter((path) => path !== '');
}

// The backed-up paths inside the project, relative to its root.
function getBackedUpPaths(projectRoot: string, backups: readonly string[]): string[] {
  return backups
    .map((original) => relative(projectRoot, original))
    .filter((path) => path !== '' && !isAbsolute(path)
      && path !== PARENT && !path.startsWith(`${ PARENT }${ sep }`));
}

function isUnder(path: string, glob: string): boolean {
  const pattern = glob.replace(TRAILING_SLASHES, '');

  return matchesGlob(path, pattern) || matchesGlob(path, `${ pattern }/**`);
}
