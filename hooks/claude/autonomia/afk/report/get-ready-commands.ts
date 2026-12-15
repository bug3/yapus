import type { DefaultBranch } from '../../../shared/afk/state/get-default-branches.ts';
import type { SubPlanBranch } from './sub-plans/get-sub-plan-branches.ts';

// A word the shell reads as itself, with no quoting.
const PLAIN_WORD = /^[\w./-]+$/u;
// Drops every stale worktree record, that of each unlocked worktree whose
// folder is gone, not only the one that holds the branch.
const PRUNE = 'git worktree prune';

// The command lines for the person to run on return, since a run sends
// nothing off the machine: one that pushes the branch and opens its pull
// request, and one that merges it once the checks pass.
export interface ReadyCommands {
  readonly push: string;
  readonly merge: string;
}

// The ready commands of the branch, quoted for the shell where it needs it;
// none for a name that starts with "-", which git would read as an option
// however it is quoted.
export function getReadyCommands(branch: string): ReadyCommands | undefined {
  if (branch.startsWith('-')) {
    return undefined;
  }

  const word = toShellWord(branch);

  return {
    push: `git push -u origin ${ word } && gh pr create --fill`,
    merge: `gh pr merge ${ word }`,
  };
}

// The ready commands of a sub-plan branch, its push run where the branch is
// checked out, since gh pr create opens the pull request of the current
// branch and git switch refuses a branch another worktree holds: in its
// linked worktree, else in the run's work root, an absolute path, after a switch
// to it. Each push reaches its place wherever the shell stands, since an
// earlier line leaves the shell in a worktree or the root on another branch.
// A branch that waits for another first merges the default branch from
// origin, when it could be read and origin has it. None for a name that
// starts with "-", or for a branch whose locked worktree's folder is gone.
export function getSubPlanCommands(
  branch: SubPlanBranch,
  defaultBranch: DefaultBranch | undefined,
  workRoot: string,
): ReadyCommands | undefined {
  const commands = getReadyCommands(branch.name);
  const steps = getPlaceSteps(branch, workRoot);

  if (commands === undefined || steps === undefined) {
    return undefined;
  }

  const merge = branch.waitsFor.length === 0 || defaultBranch?.isOnOrigin !== true
    ? []
    : [
      'git fetch origin',
      `git merge --no-edit ${ toShellWord(`origin/${ defaultBranch.name }`) }`,
    ];

  return {
    push: [...steps, ...merge, commands.push].join(' && '),
    merge: commands.merge,
  };
}

// The command that unlocks the worktree at the path, the path quoted for the
// shell where it needs it.
export function getUnlockCommand(path: string): string {
  return `git worktree unlock ${ toShellWord(path) }`;
}

// The steps that reach the place where the branch is checked out, or the
// run's work root with the branch checked out there; a switch to the branch the
// root already holds changes nothing. A branch checked out nowhere may still
// be held by the record of a worktree whose folder is gone, which git switch
// refuses until git worktree prune drops that record. None for a locked
// worktree whose folder is gone, which no step reaches.
function getPlaceSteps(branch: SubPlanBranch, workRoot: string): string[] | undefined {
  const root = `cd ${ toShellWord(workRoot) }`;
  const toBranch = `git switch ${ toShellWord(branch.name) }`;

  switch (branch.place.kind) {
    case 'worktree':
      return [`cd ${ toShellWord(branch.place.path) }`];
    case 'root':
      return [root, toBranch];
    case 'none':
      return [root, PRUNE, toBranch];
    case 'locked':
      return undefined;
  }
}

// The text as one word of the shell, quoted where the shell would read it
// otherwise.
function toShellWord(text: string): string {
  return PLAIN_WORD.test(text) ? text : `'${ text.replaceAll("'", "'\\''") }'`;
}
