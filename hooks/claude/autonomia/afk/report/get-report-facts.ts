import { basename, dirname, join } from 'node:path';
import { getFirstLine } from '../../../../shared/get-first-line.ts';
import { runGit } from '../../../../shared/git/run-git.ts';
import type { DecisionRecordRow } from '../../../../shared/decisions/decision-row-kinds.ts';
import { readDecisionRows } from '../../../../shared/decisions/read-decision-rows.ts';
import { NO_STATE_DIRECTORY } from '../../../../shared/state/resolve-state-directory.ts';
import { isMasterPlan } from '../../plans/find-master-plan.ts';
import { readPlanRows } from '../../plans/read-plan-rows.ts';
import { STATE_TREE } from '../command/start-run.ts';
import { type BoundPlan, getBoundPlan } from '../finish/read-plan-criteria.ts';
import { getRunBranch, type RunBranch } from '../landing/get-run-branch.ts';
import { readAskedReviews } from '../record/judge/read-asked-reviews.ts';
import { listMovedBranches, type MovedBranch } from '../landing/list-moved-branches.ts';
import { readFinishList } from '../../../shared/afk/record/read-finish-list.ts';
import { readRunRows, type StoredRow } from '../../../shared/afk/record/read-run-rows.ts';
import {
  DONE_OUTCOMES,
  type Fence,
  type FinishList,
  type FinishResults,
  type Goal,
  isAfterCheck,
} from '../../../../shared/afk/finish-limits.ts';
import {
  isDefaultBranch,
  listDefaultBranches,
  readDefaults,
} from '../../../shared/afk/state/get-default-branches.ts';
import { getRunName, RUN_FILES } from '../../../../shared/afk/get-run-directory.ts';
import type { EndReason, RunState } from '../../../shared/afk/state/read-run-state.ts';
import { getRunStateDirectory } from '../state/get-run-state-directory.ts';
import { readSessionLaunches, type SessionLaunches } from '../state/read-session-launches.ts';
import type { AskRow } from '../state/run-row-kinds.ts';
import { type ChangeSources, type FenceChange, getFenceChanges } from './get-fence-changes.ts';
import {
  type BranchCommits,
  countBranchCommits,
  type CountedBranch,
} from './head/count-branch-commits.ts';
import { getGoalCheck, type GoalCheck, getHeadGoals } from './head/get-goal-check.ts';
import { type FinishFiles, readFinishFiles } from './read-finish-files.ts';
import { readReportRows, type ReportRows } from './read-report-rows.ts';
import { getSubPlanBranches, type SubPlanBranches } from './sub-plans/get-sub-plan-branches.ts';

// The handover the run started from: the commit HEAD named, the commit of
// the working tree, untracked files git does not ignore included, and the
// branch checked out then as a full ref, undefined when HEAD was detached.
export interface RestorePoint {
  readonly commit: string;
  readonly workTree: string;
  readonly branch: string | undefined;
}

// The ids in the person's decision record of the run's decisions, by the
// number of their row in record.jsonl; or why the record was not read.
export type RecordIds =
  | { readonly kind: 'read'; readonly ids: ReadonlyMap<number, string> }
  | { readonly kind: 'unread'; readonly cause: string };

export interface Commit {
  readonly id: string;
  readonly subject: string;
}

// The branch the run's commits land on, as getRunBranch gives it, or the
// first line of the error that stopped a read of the branch finish.json names.
export type LandingRead =
  | RunBranch
  | { readonly kind: 'unread'; readonly cause: string };

// The branches that moved or appeared since the handover, when the report
// cannot tell the run's own, none otherwise; or the first line of the error
// that stopped their read.
export type MovedBranches =
  | { readonly kind: 'read'; readonly branches: readonly MovedBranch[] }
  | { readonly kind: 'unread'; readonly cause: string };

// The direction reviews the run asked for, D<n>, in the record's order, those
// with a verdict, and those whose last verdict asks for rework.
export interface DirectionReviews {
  readonly ids: readonly string[];
  readonly answered: readonly string[];
  readonly rework: readonly string[];
}

// The commits on the plan's branches in a run bound to a plan, or the first
// line of the error that stopped their count; moved, or moved-unread with
// that line, when the plan names no branch and the report lists the branches
// moved since the handover, whose commits it counts then; single in a run
// with no plan, whose commits line counts the commits as before.
export type PlanCommits =
  | { readonly kind: 'single' }
  | { readonly kind: 'read'; readonly commits: BranchCommits }
  | { readonly kind: 'unread'; readonly cause: string }
  | { readonly kind: 'moved'; readonly commits: BranchCommits }
  | { readonly kind: 'moved-unread'; readonly cause: string };

// Every fact of the report, each read from a command or a run file; none
// comes from a transcript, which holds the account's email.
export interface ReportFacts {
  readonly runId: string;
  // The run's work root, where git reads the facts below and the ready
  // commands start.
  readonly workRoot: string;
  // The run's state root, the directory the session was opened in, equal to
  // the work root unless the run works in another work tree.
  readonly projectRoot: string;
  // The run directory's name, <session>/<DD>T<HH-MM-SS>Z, which /afk undo
  // takes.
  readonly runName: string;
  readonly reportPath: string;
  readonly endReason: EndReason | undefined;
  // Whether the run state holds the run's end; a report of a run past its
  // time limit that a background subagent keeps active has an end reason
  // and no end.
  readonly hasEnded: boolean;
  // The goals of the handover, as getHeadGoals takes them from revision 0 or
  // finish.json, none when they name none, and whether they are verified.
  readonly goals: readonly Goal[];
  readonly goalCheck: GoalCheck;
  readonly directionReviews: DirectionReviews;
  // The session's launches since the run's start, up to its end when it has
  // ended, nested ones included, or why they were not read.
  readonly launches: SessionLaunches;
  readonly planCommits: PlanCommits;
  // The last finish check's results with the live asks of the record over
  // them (withLiveAsks), so an ask recorded after the check counts at once.
  readonly finish: FinishFiles;
  readonly rows: ReportRows;
  // The asks the report lists, in the record's order: the live asks that name
  // an item finish counts asked, and the ask behind each item finish counts
  // asked that no live ask names.
  readonly asks: readonly AskRow[];
  readonly recordIds: RecordIds;
  readonly fences: readonly FenceChange[];
  // The commits since the restore point, newest first: those the landing
  // branch holds since its base when it is elsewhere, else those HEAD holds
  // since the work root's base (getWorkRootBase).
  readonly commits: readonly Commit[];
  // The commits since the restore point that HEAD holds and the landing
  // branch does not, newest first, when that branch is elsewhere; empty
  // otherwise, when commits holds HEAD's.
  readonly rootCommits: readonly Commit[];
  // The commits since the restore point that HEAD holds, newest first, when
  // the landing branch is elsewhere and HEAD holds its tip; undefined
  // otherwise, or when git could not tell whether HEAD holds it.
  readonly heldCommits: readonly Commit[] | undefined;
  // The checked-out branch, empty when HEAD is detached.
  readonly branch: string;
  // The branch the run's commits land on, as finish.json names it, or why it
  // was not read, when the fences and the commits are the work root's.
  readonly landing: LandingRead;
  readonly moved: MovedBranches;
  // The branches that count as the default, as full refs.
  readonly defaultBranches: readonly string[];
  // The refs of the restore point, all under restorePrefix, and the branch
  // checked out at the handover, whose copy the report names.
  readonly restorePrefix: string;
  readonly restoreRefs: readonly string[];
  readonly handoverBranch: string | undefined;
  // The branches of a master plan's sub-plans the run made, a single plan, or
  // why they could not be read.
  readonly subPlans: SubPlanBranches;
}

const RESTORE_REF_PREFIX = 'refs/yapus/afk';
// How the commits line names the work root's branch when HEAD is detached.
const DETACHED = 'HEAD';
const BRANCHES = 'refs/heads/';

// The plan the run is bound to, undefined when it has none, or the first line
// of the error that stopped its read.
type BoundPlanRead =
  | { readonly kind: 'read'; readonly plan: BoundPlan | undefined }
  | { readonly kind: 'unread'; readonly cause: string };

// What the report reads on the branch the run's commits land on.
interface LandingFacts {
  readonly landing: LandingRead;
  readonly fences: readonly FenceChange[];
  readonly commits: readonly Commit[];
  readonly rootCommits: readonly Commit[];
  readonly heldCommits: readonly Commit[] | undefined;
}

// The restore point with where the work root's own commits count from, as
// getWorkRootBase gives it.
interface RootRestorePoint extends RestorePoint {
  readonly rootBase: string;
}

// The fences of the finish list and where the report looks for their changes
// outside the named branch.
interface FenceReads {
  readonly fences: readonly Fence[];
  readonly sources: ChangeSources;
}

// The facts of the run's report, read from the run directory and from git in
// the run's work root; the default branches and the sub-plan branches are read
// with env. A failed read of the branch finish.json names, or of the branches
// that moved, gives its cause in place of their facts, so the rest of the
// report is still written.
export function getReportFacts(
  state: RunState,
  restorePoint: RestorePoint,
  env: NodeJS.ProcessEnv,
): ReportFacts {
  const root = state.workRoot;
  const rows = readReportRows(join(state.runDirectory, RUN_FILES.record));
  const finish = withLiveAsks(readFinishFiles(state.runDirectory), rows.liveAsks);
  const fences = finish.list.kind === 'read' ? finish.list.value.fences : [];
  const backups = rows.rows.flatMap((row) => (row.kind === 'backup' ? [row.original] : []));
  const restorePrefix = `${ RESTORE_REF_PREFIX }/${ state.runId }/`;
  // The finish list as the finish check reads it, criteria included, which
  // the report's own reading leaves out.
  const read = readFinishList(state.runDirectory);
  const list = read.kind === 'list' ? read.list : undefined;
  const bound = readBoundPlan(state, list);
  const branch = getLines(root, ['branch', '--show-current']).join('');
  // The state root's tree stamp is no copy the report counts.
  const restoreRefs = getLines(root, ['for-each-ref', '--format=%(refname)', restorePrefix])
    .filter((ref) => ref !== `${ restorePrefix }${ STATE_TREE }`);
  const rootBase = getWorkRootBase(branch, { ...restorePoint, restorePrefix, restoreRefs });
  // An unread plan cannot tell a master plan: the named branch is read as a
  // single plan's.
  const onLanding = readLanding(
    { state, list, plan: bound.kind === 'read' ? bound.plan : undefined },
    { ...restorePoint, rootBase },
    {
      fences,
      sources: {
        projectRoot: root,
        workTree: restorePoint.workTree,
        backups,
        ...state.projectRoot === root
          ? {}
          : { stateRoot: { root: state.projectRoot, restorePrefix } },
      },
    },
  );
  const defaults = readDefaults(root, env);
  const defaultBranches = listDefaultBranches(defaults);
  const stored = readRunRows(state.runDirectory);
  const goalFile = { goals: list?.goals, text: read.kind === 'list' ? read.text : undefined };
  const subPlans: SubPlanBranches = bound.kind === 'unread' ? bound : readSubPlans(
    { state, plan: bound.plan },
    {
      restorePrefix,
      handoverCommit: restorePoint.commit,
      handoverBranch: restorePoint.branch,
      rootBranch: branch,
      defaults,
      defaultBranches,
    },
    env,
  );
  const moved = readMovedBranches(
    state,
    { list, bound, rootBranch: branch, defaultBranches, handoverCommit: restorePoint.commit },
    env,
  );

  return {
    runId: state.runId,
    workRoot: root,
    projectRoot: state.projectRoot,
    runName: getRunName(state.runDirectory),
    reportPath: join(state.runDirectory, RUN_FILES.report),
    endReason: state.endReason,
    hasEnded: state.endedAt !== undefined,
    goals: getHeadGoals(goalFile, stored),
    goalCheck: getGoalCheck(goalFile, stored),
    directionReviews: getDirectionReviews(stored),
    launches: readRunLaunches(state, env),
    planCommits: bound.kind === 'read' && bound.plan !== undefined
      ? readPlanCommits(
        root,
        {
          landing: onLanding.landing, named: list?.branch, rootBranch: branch, subPlans, moved,
          rowIds: getRowIds(bound.plan.text),
        },
        { restorePrefix, handoverCommit: restorePoint.commit, rootBase, env },
      )
      : { kind: 'single' },
    finish,
    rows,
    asks: getListedAsks(finish, rows),
    recordIds: getRecordIds(state),
    fences: onLanding.fences,
    commits: onLanding.commits,
    rootCommits: onLanding.rootCommits,
    heldCommits: onLanding.heldCommits,
    branch,
    landing: onLanding.landing,
    moved,
    defaultBranches,
    restorePrefix,
    restoreRefs,
    handoverBranch: restorePoint.branch,
    subPlans,
  };
}

// The direction reviews D<n> the run asked for, each once, by their judge
// rows that a later check row names (readAskedReviews), as the Stop hook
// counts them, so a judge row alone counts for nothing; those with a verdict
// row, and those whose last verdict row is a REWORK.
function getDirectionReviews(rows: readonly StoredRow[]): DirectionReviews {
  const ids = [...new Set(readAskedReviews(rows).map(({ fields }) => String(fields.item)))];
  const isVerdict = (row: StoredRow, id: string): boolean =>
    row.kind === 'verdict' && row.fields.item === id;

  return {
    ids,
    answered: ids.filter((id) => rows.some((row) => isVerdict(row, id))),
    rework: ids.filter((id) =>
      rows.findLast((row) => isVerdict(row, id))?.fields.verdict === 'REWORK'),
  };
}

// The launches of the run's session since its start, up to its end when it has
// ended, nested ones included, from the agent record of the state directory
// the run acts in, or why they were not read. The session is the run
// directory's parent, as getRunDirectory names it.
function readRunLaunches(state: RunState, env: NodeJS.ProcessEnv): SessionLaunches {
  const directory = getRunStateDirectory(state.pluginDataDir, env);

  switch (directory.kind) {
    case 'unconfigured':
      return { kind: 'unread', cause: NO_STATE_DIRECTORY };
    case 'invalid':
      return { kind: 'unread', cause: directory.detail };
    case 'resolved':
      break;
  }

  const read = readSessionLaunches(directory.path, basename(dirname(state.runDirectory)));
  const start = Date.parse(state.startedAt);
  const end = state.endedAt === undefined ? Infinity : Date.parse(state.endedAt);

  return read.kind === 'unread'
    ? read
    : {
      kind: 'read',
      launches: read.launches.filter(({ time }) =>
        Date.parse(time) >= start && Date.parse(time) <= end),
    };
}

// The ids of the plan's rows, as readPlanRows reads them; none for a plan
// with no table of rows or no text.
function getRowIds(planText: string | undefined): readonly string[] {
  const rows = planText === undefined ? { kind: 'none' as const } : readPlanRows(planText);

  return rows.kind === 'none' ? [] : rows.rows.map(({ id }) => id);
}

// The commits on the plan's branches since the handover, the landing branch
// first: the branch finish.json names, from its base when the report reads
// it elsewhere, else from its copy or the handover commit when it is not the
// work root's, as in a master plan's run; else the work root's HEAD, named
// HEAD when detached, from its base (getWorkRootBase); then the Sub-plans
// branches
// the run made, and each branch named after one of them and a row id of the
// plan; last the work root's HEAD as above when it is not counted first, as
// beside a branch finish.json names elsewhere, so the commits the run left on
// it still count. When the report lists branches moved since the handover, as
// for a plan that names no branch on a default branch, the work root's HEAD
// first, then each moved branch, labeled moved. A git command that fails gives
// its first line, as does a failed read of the moved branches.
function readPlanCommits(
  root: string,
  reads: {
    readonly landing: LandingRead;
    readonly named: string | undefined;
    readonly rootBranch: string;
    readonly subPlans: SubPlanBranches;
    readonly moved: MovedBranches;
    readonly rowIds: readonly string[];
  },
  handover: {
    readonly restorePrefix: string;
    readonly handoverCommit: string;
    readonly rootBase: string;
    readonly env: NodeJS.ProcessEnv;
  },
): PlanCommits {
  const { landing, named, rootBranch, subPlans, moved, rowIds } = reads;
  const { restorePrefix, handoverCommit, env } = handover;

  if (moved.kind === 'unread') {
    return { kind: 'moved-unread', cause: moved.cause };
  }

  const isMoved = moved.branches.length > 0;
  const subPlanNames = subPlans.kind === 'master' ? subPlans.branches.map(({ name }) => name) : [];
  const isNamedApart = named !== undefined && named !== rootBranch;
  const workRoot: CountedBranch = {
    name: rootBranch === '' ? DETACHED : rootBranch,
    tip: 'HEAD',
    base: handover.rootBase,
  };
  let first: CountedBranch | undefined;

  if (landing.kind === 'elsewhere') {
    first = { name: landing.name, tip: `refs/heads/${ landing.name }`, base: landing.base };
  } else if (!isNamedApart) {
    first = workRoot;
  }

  let names = subPlanNames;

  if (isMoved) {
    names = moved.branches.map(({ name }) => name);
  } else if (first === undefined && isNamedApart) {
    names = [named, ...subPlanNames];
  }

  try {
    const commits = countBranchCommits(
      root,
      { first, names, last: first === workRoot ? undefined : workRoot, rowIds, restorePrefix,
        handoverCommit },
      env,
    );

    return isMoved ? { kind: 'moved', commits } : { kind: 'read', commits };
  } catch (error) {
    const cause = getFirstLine(error);

    return isMoved ? { kind: 'moved-unread', cause } : { kind: 'unread', cause };
  }
}

// Where the work root's own commits count from: the copy of its branch under
// the restore point when the run ended on a branch other than the one checked
// out at the handover that had a copy then, so the commits it held before the
// run are not counted; else the handover commit.
function getWorkRootBase(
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

// The finish files with each item of the last check that neither passes nor
// is held made asked while a live ask names it, as the finish check would
// give it; an item the check found asked stays asked after a reply or a
// revision ended its ask, until the next check.
function withLiveAsks(finish: FinishFiles, liveAsks: readonly AskRow[]): FinishFiles {
  const { results } = finish;

  if (results.kind !== 'read') {
    return finish;
  }

  const asked = new Set(liveAsks.flatMap(({ items }) => items));
  const items: FinishResults['items'] = results.value.items.map((item) =>
    (!DONE_OUTCOMES.has(item.outcome) && asked.has(item.id)
      ? { ...item, outcome: 'asked' }
      : item));

  return { ...finish, results: { kind: 'read', value: { ...results.value, items } } };
}

// The live asks that name an item finish counts asked and, for each item
// counted asked that no live ask names, the newest ask row the check read
// (isAfterCheck) that holds the item, in the record's order: a reply or a
// revision ends that ask before the next check counts the item again, and
// the count still needs its question. An ask whose items all pass or are
// held waits on nothing.
function getListedAsks(finish: FinishFiles, rows: ReportRows): readonly AskRow[] {
  const { results } = finish;

  if (results.kind !== 'read') {
    return rows.liveAsks;
  }

  const asked = new Set(results.value.items
    .filter(({ outcome }) => outcome === 'asked')
    .map(({ id }) => id));
  const live = rows.liveAsks.filter(({ items }) => items.some((id) => asked.has(id)));
  const liveItems = new Set(live.flatMap(({ items }) => items));
  const behind = [...asked]
    .filter((id) => !liveItems.has(id))
    .map((id) => rows.asks.findLast((ask) =>
      ask.items.includes(id) && !isAfterCheck(results.value, ask)))
    .filter((ask) => ask !== undefined);
  const byRow = new Map([...live, ...behind].map((ask) => [ask.n, ask]));

  return [...byRow.values()].toSorted((first, second) => first.n - second.n);
}

// The plan the run is bound to, by the finish check's rule, or the first line
// of the error that stopped its read.
function readBoundPlan(state: RunState, list: FinishList | undefined): BoundPlanRead {
  try {
    return { kind: 'read', plan: getBoundPlan(state, list) };
  } catch (error) {
    return { kind: 'unread', cause: getFirstLine(error) };
  }
}

// The branches that moved since the handover, when the report cannot tell
// which is the run's: finish.json names no branch or cannot be read, no master
// plan is bound, an unread plan read as none, and the work root is on a
// default branch or detached, so its own branch holds no work of the run;
// none otherwise. A git command that fails gives its first line.
function readMovedBranches(
  state: RunState,
  reads: {
    readonly list: FinishList | undefined;
    readonly bound: BoundPlanRead;
    readonly rootBranch: string;
    readonly defaultBranches: readonly string[];
    readonly handoverCommit: string;
  },
  env: NodeJS.ProcessEnv,
): MovedBranches {
  const { list, bound, rootBranch } = reads;
  const planText = bound.kind === 'read' ? bound.plan?.text : undefined;
  const isMaster = planText !== undefined && isMasterPlan(planText);
  const isOnDefault = rootBranch === '' || isDefaultBranch(reads.defaultBranches, rootBranch);

  if (list?.branch !== undefined || isMaster || !isOnDefault) {
    return { kind: 'read', branches: [] };
  }

  try {
    return {
      kind: 'read',
      branches: listMovedBranches(state, { commit: reads.handoverCommit, rootBranch }, env),
    };
  } catch (error) {
    return { kind: 'unread', cause: getFirstLine(error) };
  }
}

// The branch the run's commits land on, with the fences and the commits read
// on it. A failed read of the branch finish.json names, or of its fences or
// its commits, gives its cause with the work root's fences and commits; a
// failed read of the work root's own throws.
function readLanding(
  run: Parameters<typeof getRunBranch>[0],
  restorePoint: RootRestorePoint,
  reads: FenceReads,
): LandingFacts {
  const landing = readRunBranch(run, restorePoint);

  try {
    return readOnLanding(landing, restorePoint, reads);
  } catch (error) {
    if (landing.kind !== 'elsewhere') {
      throw error;
    }

    return readOnLanding({ kind: 'unread', cause: getFirstLine(error) }, restorePoint, reads);
  }
}

// The branch finish.json names, as getRunBranch gives it, or the first line
// of the error that stopped its read.
function readRunBranch(
  run: Parameters<typeof getRunBranch>[0],
  restorePoint: RestorePoint,
): LandingRead {
  try {
    return getRunBranch(run, () => restorePoint.commit);
  } catch (error) {
    return { kind: 'unread', cause: getFirstLine(error) };
  }
}

// The fences and the commits read on the landing branch when it is elsewhere,
// those of the work root, the state root's beside it, otherwise, with HEAD's
// commits when HEAD holds that branch's tip; a git command that fails throws,
// but the one that asks whether HEAD holds the tip.
function readOnLanding(
  landing: LandingRead,
  restorePoint: RootRestorePoint,
  reads: FenceReads,
): LandingFacts {
  const root = reads.sources.projectRoot;

  return {
    landing,
    fences: getFenceChanges(
      reads.fences,
      landing.kind === 'elsewhere' ? { ...reads.sources, landing } : reads.sources,
    ),
    commits: readCommits(root, [getCommitRange(landing, restorePoint)]),
    rootCommits: landing.kind === 'elsewhere'
      ? readCommits(
        root,
        [`${ restorePoint.rootBase }..HEAD`, '--not', `refs/heads/${ landing.name }`],
      )
      : [],
    heldCommits: landing.kind === 'elsewhere' && holdsTip(root, landing.name)
      ? readCommits(root, [`${ restorePoint.rootBase }..HEAD`])
      : undefined,
  };
}

// Whether HEAD in root holds the branch's tip, as HEAD itself or an ancestor
// of it; a git command that fails or cannot run reads as not held.
function holdsTip(root: string, name: string): boolean {
  const args = ['merge-base', '--is-ancestor', `refs/heads/${ name }`, 'HEAD'];

  try {
    return runGit(args, root, process.env).status === 0;
  } catch {
    return false;
  }
}

// The revision range of the run's commits: the landing branch's since its
// base when it is elsewhere, else HEAD's since the work root's base.
function getCommitRange(landing: LandingRead, restorePoint: RootRestorePoint): string {
  return landing.kind === 'elsewhere'
    ? `${ landing.base }..refs/heads/${ landing.name }`
    : `${ restorePoint.rootBase }..HEAD`;
}

// The sub-plan branches of the run, or the first line of the error that
// stopped their read, so the rest of the report is still written.
function readSubPlans(...args: Parameters<typeof getSubPlanBranches>): SubPlanBranches {
  try {
    return getSubPlanBranches(...args);
  } catch (error) {
    return { kind: 'unread', cause: getFirstLine(error) };
  }
}

// The model rows the run's decide wrote into the person's decision record,
// found by the run's id and project, its state root: a run's id is its start
// to the second.
function getRecordIds(state: RunState): RecordIds {
  const { recordDirectory: directory, runId, projectRoot } = state;

  if (directory === undefined) {
    return { kind: 'unread', cause: 'the run names no decision record directory' };
  }

  let rows: readonly DecisionRecordRow[];

  try {
    ({ rows } = readDecisionRows(directory));
  } catch (error) {
    return { kind: 'unread', cause: `cannot read ${ directory }: ${ getFirstLine(error) }` };
  }

  return {
    kind: 'read',
    ids: new Map(rows.flatMap((row) => (
      row.kind === 'model' && row.run === runId && row.project === projectRoot
        ? [[row.runRow, row.id] as const]
        : []
    ))),
  };
}

// The commits git log gives for the revisions in root, newest first.
function readCommits(root: string, revisions: readonly string[]): Commit[] {
  return getLines(root, ['log', '--format=%h%x09%s', ...revisions]).map(readCommit);
}

function readCommit(line: string): Commit {
  const tab = line.indexOf('\t');

  return { id: line.slice(0, tab), subject: line.slice(tab + 1) };
}

// The non-empty lines git prints; a git command that fails throws.
function getLines(root: string, args: readonly string[]): string[] {
  const run = runGit(args, root, process.env);

  if (run.status !== 0) {
    throw new Error(`git ${ args.join(' ') } in ${ root }: exit ${ String(run.status) }`);
  }

  return run.stdout.split('\n').filter((line) => line !== '');
}
