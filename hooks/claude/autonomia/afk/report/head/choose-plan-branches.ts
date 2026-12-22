import { isDefaultBranch } from '../../../../shared/afk/state/get-default-branches.ts';
import { isMasterPlan } from '../../../../shared/plans/find-master-plan.ts';
import { readPlanRows } from '../../../../shared/plans/read-plan-rows.ts';
import type { RunBranch } from '../../landing/get-run-branch.ts';
import type { CountedBranch, PlanBranchReads } from './count-branch-commits.ts';

// How the commits line names the work root's branch when HEAD is detached.
const DETACHED = 'HEAD';
const BRANCHES = 'refs/heads/';

// The plan's branches with their tips and bases, as countBranchCommits and
// listCountedBranches take them, for a run bound to a plan: first the landing
// branch, the branch finish.json names from its base when it is elsewhere,
// else, unless finish.json names another branch than the work root's, the
// work root's HEAD, named HEAD when detached, from rootBase; then the moved
// branches when there are any, else the branch finish.json names when no
// branch comes first and it is not the work root's, then the Sub-plans
// branches the run made; last the work root's HEAD as above when it does not
// come first, as beside a branch finish.json names elsewhere, so the commits
// the run left on it still count. Reads nothing but its arguments.
export function choosePlanBranches(
  reads: {
    readonly landing: RunBranch | { readonly kind: 'unread' };
    readonly named: string | undefined;
    readonly rootBranch: string;
    readonly subPlanNames: readonly string[];
    readonly moved: readonly string[];
    readonly rowIds: readonly string[];
  },
  handover: {
    readonly restorePrefix: string;
    readonly handoverCommit: string;
    readonly rootBase: string;
  },
): PlanBranchReads {
  const { landing, named, rootBranch, subPlanNames, moved, rowIds } = reads;
  const isNamedApart = named !== undefined && named !== rootBranch;
  const workRoot: CountedBranch = {
    name: rootBranch === '' ? DETACHED : rootBranch,
    tip: 'HEAD',
    base: handover.rootBase,
  };
  let first: CountedBranch | undefined;

  if (landing.kind === 'elsewhere') {
    first = { name: landing.name, tip: `${ BRANCHES }${ landing.name }`, base: landing.base };
  } else if (!isNamedApart) {
    first = workRoot;
  }

  let names = subPlanNames;

  if (moved.length > 0) {
    names = moved;
  } else if (first === undefined && isNamedApart) {
    names = [named, ...subPlanNames];
  }

  return {
    first,
    names,
    last: first === workRoot ? undefined : workRoot,
    rowIds,
    restorePrefix: handover.restorePrefix,
    handoverCommit: handover.handoverCommit,
  };
}

// The ids of the plan's rows, as readPlanRows reads them; none for a plan
// with no table of rows or no text.
export function getRowIds(planText: string | undefined): readonly string[] {
  const rows = planText === undefined ? { kind: 'none' as const } : readPlanRows(planText);

  return rows.kind === 'none' ? [] : rows.rows.map(({ id }) => id);
}

// Whether the plan's branches are the branches moved since the handover,
// since the report cannot tell which is the run's: finish.json names no branch
// or cannot be read, no master plan is bound, an unread plan read as none,
// and the work root is on a default branch or detached, so its own branch
// holds no work of the run.
export function isMovedRead(reads: {
  readonly named: string | undefined;
  readonly planText: string | undefined;
  readonly rootBranch: string;
  readonly defaultBranches: readonly string[];
}): boolean {
  const { planText, rootBranch } = reads;
  const isMaster = planText !== undefined && isMasterPlan(planText);
  const isOnDefault = rootBranch === '' || isDefaultBranch(reads.defaultBranches, rootBranch);

  return reads.named === undefined && !isMaster && isOnDefault;
}

// Where the work root's own commits count from: the copy of its branch under
// the restore point when the run ended on a branch other than the one checked
// out at the handover that had a copy then, so the commits it held before the
// run are not counted; else the handover commit.
export function getWorkRootBase(
  rootBranch: string,
  handover: {
    readonly restorePrefix: string;
    readonly restoreRefs: readonly string[];
    readonly commit: string;
    readonly branch: string | undefined;
  },
): string {
  const ref = `${ BRANCHES }${ rootBranch }`;
  const copy = `${ handover.restorePrefix }heads/${ rootBranch }`;
  const isOther = rootBranch !== '' && ref !== handover.branch;

  return isOther && handover.restoreRefs.includes(copy) ? copy : handover.commit;
}
