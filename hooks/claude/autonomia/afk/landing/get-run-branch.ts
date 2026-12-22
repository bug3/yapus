import { runGit } from '../../../../shared/git/run-git.ts';
import { isMasterPlan } from '../../../shared/plans/find-master-plan.ts';
import type { BoundPlan } from '../finish/read-plan-criteria.ts';
import { getRestorePointRef } from '../restore-point/get-restore-point-ref.ts';
import type { FinishList } from '../../../../shared/afk/finish-limits.ts';
import type { RunState } from '../../../shared/afk/state/read-run-state.ts';
import { type BranchPlace, readPlaces } from './read-places.ts';

// Where a branch other than the work root's own is.
type LandingPlace = Exclude<BranchPlace, { readonly kind: 'root' }>;

export type RunBranch =
  // No branch named, a master plan bound, or the named branch checked out in
  // the run's work root: the run's work is read in its work root.
  | { readonly kind: 'work-root' }
  // The named branch, by its short name, checked out in another worktree or
  // nowhere, with the ref or commit its run's work counts from.
  | {
    readonly kind: 'elsewhere';
    readonly name: string;
    readonly place: LandingPlace;
    readonly base: string;
  }
  // A named branch the repository does not hold.
  | { readonly kind: 'missing'; readonly name: string };

const WORK_ROOT: RunBranch = { kind: 'work-root' };
const NOWHERE: LandingPlace = { kind: 'none' };
const BRANCHES = 'refs/heads/';
// The restore point's copy of a branch, under the point's ref.
const COPIES = '/heads/';
const SUCCESS = 0;
const NOT_FOUND = 1;

interface Git {
  // The trimmed stdout of git run with args; any exit but 0 throws.
  readonly run: (args: readonly string[]) => string;
  // Whether the full ref exists.
  readonly has: (ref: string) => boolean;
  // The last commit the two commits share, or undefined when they share none.
  readonly share: (one: string, other: string) => string | undefined;
}

// The branch the run's commits land on, given its state, its finish list and
// the plan it is bound to. Work root, with no git run and no file read, when
// the list names no branch or the bound plan is a master plan; else, by git
// in the run's work root, missing when no ref is refs/heads/<name> letter for
// letter, work root when the work root has it checked out, and elsewhere
// with its place by git worktree list otherwise. Its base is its copy under the
// restore point's ref when that copy exists, else the last commit that the
// commit getHandoverCommit gives, called only then, and the branch's tip
// share, or the given commit when they share none. A git command that fails
// throws; reads only.
export function getRunBranch(
  run: {
    readonly state: RunState;
    readonly list: FinishList | undefined;
    readonly plan: BoundPlan | undefined;
  },
  getHandoverCommit: () => string,
): RunBranch {
  const name = run.list?.branch;
  const planText = run.plan?.text;

  if (name === undefined || (planText !== undefined && isMasterPlan(planText))) {
    return WORK_ROOT;
  }

  const git = getGit(run.state.workRoot);
  const ref = `${ BRANCHES }${ name }`;

  // Not git.has: on a file system that ignores case, show-ref finds a loose
  // ref by a name in another letter case, which then matches no place.
  if (!git.run(['for-each-ref', '--format=%(refname)', ref]).split('\n').includes(ref)) {
    return { kind: 'missing', name };
  }

  const places = readPlaces(
    git.run(['worktree', 'list', '--porcelain']),
    git.run(['branch', '--show-current']),
  );
  const place = places.get(name) ?? NOWHERE;

  if (place.kind === 'root') {
    return WORK_ROOT;
  }

  const copy = `${ getRestorePointRef(run.state.runId) }${ COPIES }${ name }`;

  if (git.has(copy)) {
    return { kind: 'elsewhere', name, place, base: copy };
  }

  const handover = getHandoverCommit();

  // From the commit both share, so that a branch opened off the handover's
  // line reads none of that line's own changes as undone.
  return { kind: 'elsewhere', name, place, base: git.share(handover, ref) ?? handover };
}

// git in root with the process's environment, which runGit rids of the
// variables a git hook exports.
function getGit(root: string): Git {
  return {
    run: (args) => {
      const run = runGit(args, root, process.env);

      if (run.status !== SUCCESS) {
        throw getGitError(root, args, run.status);
      }

      return run.stdout.trim();
    },
    has: (ref) => {
      const args = ['show-ref', '--verify', '--quiet', ref];
      const run = runGit(args, root, process.env);

      if (run.status !== SUCCESS && run.status !== NOT_FOUND) {
        throw getGitError(root, args, run.status);
      }

      return run.status === SUCCESS;
    },
    share: (one, other) => {
      const args = ['merge-base', one, other];
      const run = runGit(args, root, process.env);

      if (run.status !== SUCCESS && run.status !== NOT_FOUND) {
        throw getGitError(root, args, run.status);
      }

      return run.status === SUCCESS ? run.stdout.trim() : undefined;
    },
  };
}

function getGitError(root: string, args: readonly string[], status: number): Error {
  return new Error(`git ${ args.join(' ') } in ${ root }: exit ${ String(status) }`);
}
