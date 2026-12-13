import { existsSync } from 'node:fs';

export type BranchPlace =
  | { readonly kind: 'root' } // checked out in the run's work root
  | { readonly kind: 'worktree'; readonly path: string } // in a linked worktree, absolute
  | { readonly kind: 'none' } // checked out nowhere
  | { readonly kind: 'locked'; readonly path: string }; // a locked worktree whose folder is gone

const WORKTREE_LINE = 'worktree ';
const BRANCH_LINE = 'branch refs/heads/';
// The line of a worktree whose directory is gone, alone or with a reason.
const PRUNABLE_LINE = 'prunable';
// The line of a locked worktree, alone or with a reason; git lists a locked
// worktree whose directory is gone as locked, never as prunable.
const LOCKED_LINE = 'locked';

// Where each branch checked out in a worktree is, given the output of git
// worktree list --porcelain and the branch the run's work root has checked
// out, empty when HEAD is detached: the run's work root for the root's own
// branch, else the absolute path of its linked worktree, unless that
// worktree's directory is gone: nowhere then, or the locked worktree's path
// when a lock keeps its record. Reads whether each such directory exists.
export function readPlaces(worktreeList: string, rootBranch: string): Map<string, BranchPlace> {
  const worktrees = worktreeList.split('\n\n').flatMap((block) => {
    const lines = block.split('\n');
    const path = lines.find((line) => line.startsWith(WORKTREE_LINE))?.slice(WORKTREE_LINE.length);
    const branch = lines.find((line) => line.startsWith(BRANCH_LINE))?.slice(BRANCH_LINE.length);
    const hasLine = (name: string): boolean =>
      lines.some((line) => line === name || line.startsWith(`${ name } `));

    if (path === undefined || branch === undefined || hasLine(PRUNABLE_LINE)) {
      return [];
    }

    const place: BranchPlace = hasLine(LOCKED_LINE) && !existsSync(path)
      ? { kind: 'locked', path }
      : { kind: 'worktree', path };

    return [[branch, place] as const];
  });
  const places = new Map<string, BranchPlace>(worktrees);

  if (rootBranch !== '') {
    places.set(rootBranch, { kind: 'root' });
  }

  return places;
}
