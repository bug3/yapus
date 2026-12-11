import { basename, join } from 'node:path';
import { getFirstLine } from '../../../../shared/get-first-line.ts';
import { runGit } from '../../../../shared/git/run-git.ts';
import type { DecisionRecordRow } from '../../decisions/store/decision-row-kinds.ts';
import { readDecisionRows } from '../../decisions/store/read-decision-rows.ts';
import { isMasterPlan } from '../../plans/find-master-plan.ts';
import { STATE_TREE } from '../command/start-run.ts';
import { type BoundPlan, getBoundPlan } from '../finish/read-plan-criteria.ts';
import { getRunBranch, type RunBranch } from '../landing/get-run-branch.ts';
import { listMovedBranches, type MovedBranch } from '../landing/list-moved-branches.ts';
import { readFinishList } from '../record/read-finish-list.ts';
import type { FinishList } from '../state/finish-limits.ts';
import {
  isDefaultBranch,
  listDefaultBranches,
  readDefaults,
} from '../state/get-default-branches.ts';
import { RUN_FILES } from '../state/get-run-directory.ts';
import type { EndReason, RunState } from '../state/read-run-state.ts';
import { type FenceChange, getFenceChanges } from './get-fence-changes.ts';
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
  // The run directory's name, which /afk undo takes.
  readonly runName: string;
  readonly reportPath: string;
  readonly endReason: EndReason | undefined;
  readonly finish: FinishFiles;
  readonly rows: ReportRows;
  readonly recordIds: RecordIds;
  readonly fences: readonly FenceChange[];
  // The commits since the restore point, newest first: those the landing
  // branch holds since its base when it is elsewhere, else those HEAD holds.
  readonly commits: readonly Commit[];
  // The commits since the restore point that HEAD holds and the landing
  // branch does not, newest first, when that branch is elsewhere; empty
  // otherwise, when commits holds HEAD's.
  readonly rootCommits: readonly Commit[];
  // The checked-out branch, empty when HEAD is detached.
  readonly branch: string;
  // The branch the run's commits land on, as finish.json names it.
  readonly landing: RunBranch;
  // The branches that moved or appeared since the handover, when the report
  // cannot tell the run's own; empty otherwise.
  readonly moved: readonly MovedBranch[];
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

// The plan the run is bound to, undefined when it has none, or the first line
// of the error that stopped its read.
type BoundPlanRead =
  | { readonly kind: 'read'; readonly plan: BoundPlan | undefined }
  | { readonly kind: 'unread'; readonly cause: string };

// The facts of the run's report, read from the run directory and from git in
// the run's work root; the default branches and the sub-plan branches are read
// with env.
export function getReportFacts(
  state: RunState,
  restorePoint: RestorePoint,
  env: NodeJS.ProcessEnv,
): ReportFacts {
  const root = state.workRoot;
  const finish = readFinishFiles(state.runDirectory);
  const fences = finish.list.kind === 'read' ? finish.list.value.fences : [];
  const rows = readReportRows(join(state.runDirectory, RUN_FILES.record));
  const backups = rows.rows.flatMap((row) => (row.kind === 'backup' ? [row.original] : []));
  const restorePrefix = `${ RESTORE_REF_PREFIX }/${ state.runId }/`;
  // The finish list as the finish check reads it, criteria included, which
  // the report's own reading leaves out.
  const read = readFinishList(state.runDirectory);
  const list = read.kind === 'list' ? read.list : undefined;
  const bound = readBoundPlan(state, list);
  // An unread plan cannot tell a master plan: the named branch is read as a
  // single plan's.
  const landing = getRunBranch(
    { state, list, plan: bound.kind === 'read' ? bound.plan : undefined },
    () => restorePoint.commit,
  );
  const branch = getLines(root, ['branch', '--show-current']).join('');
  const defaults = readDefaults(root, env);
  const defaultBranches = listDefaultBranches(defaults);

  return {
    runId: state.runId,
    workRoot: root,
    projectRoot: state.projectRoot,
    runName: basename(state.runDirectory),
    reportPath: join(state.runDirectory, RUN_FILES.report),
    endReason: state.endReason,
    finish,
    rows,
    recordIds: getRecordIds(state),
    fences: getFenceChanges(fences, {
      projectRoot: root,
      workTree: restorePoint.workTree,
      backups,
      ...state.projectRoot === root
        ? {}
        : { stateRoot: { root: state.projectRoot, restorePrefix } },
      ...landing.kind === 'elsewhere' ? { landing } : {},
    }),
    commits: readCommits(root, [getCommitRange(landing, restorePoint)]),
    rootCommits: landing.kind === 'elsewhere'
      ? readCommits(
        root,
        [`${ restorePoint.commit }..HEAD`, '--not', `refs/heads/${ landing.name }`],
      )
      : [],
    branch,
    landing,
    moved: readMovedBranches(
      state,
      { list, bound, rootBranch: branch, defaultBranches, handoverCommit: restorePoint.commit },
      env,
    ),
    defaultBranches,
    restorePrefix,
    // The state root's tree stamp is no copy the report counts.
    restoreRefs: getLines(root, ['for-each-ref', '--format=%(refname)', restorePrefix])
      .filter((ref) => ref !== `${ restorePrefix }${ STATE_TREE }`),
    handoverBranch: restorePoint.branch,
    subPlans: bound.kind === 'unread' ? bound : readSubPlans(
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
    ),
  };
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
// none otherwise.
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
): MovedBranch[] {
  const { list, bound, rootBranch } = reads;
  const planText = bound.kind === 'read' ? bound.plan?.text : undefined;
  const isMaster = planText !== undefined && isMasterPlan(planText);
  const isOnDefault = rootBranch === '' || isDefaultBranch(reads.defaultBranches, rootBranch);

  return list?.branch === undefined && !isMaster && isOnDefault
    ? listMovedBranches(state, { commit: reads.handoverCommit, rootBranch }, env)
    : [];
}

// The revision range of the run's commits: the landing branch's since its
// base when it is elsewhere, else HEAD's since the handover.
function getCommitRange(landing: RunBranch, restorePoint: RestorePoint): string {
  return landing.kind === 'elsewhere'
    ? `${ landing.base }..refs/heads/${ landing.name }`
    : `${ restorePoint.commit }..HEAD`;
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
