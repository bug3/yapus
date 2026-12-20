import { join } from 'node:path';
import { getFirstLine } from '../../../../../shared/get-first-line.ts';
import { isRecord } from '../../../../../shared/is-record.ts';
import { getPlansDirectory } from '../../../../../shared/plan-link/get-plans-directory.ts';
import {
  readFinishList,
  type ReadFinishList,
} from '../../../../shared/afk/record/read-finish-list.ts';
import { readRunRows, type StoredRow } from '../../../../shared/afk/record/read-run-rows.ts';
import type { RunState } from '../../../../shared/afk/state/read-run-state.ts';
import { countLaunches } from '../../../../shared/gates/launch/admit-launch.ts';
import { readLimit } from '../../../../../shared/settings/read-limit.ts';
import { type PlanRows, readPlanRows, toPlanId } from '../../../plans/read-plan-rows.ts';
import { type BoundPlan, getBoundPlan } from '../../finish/read-plan-criteria.ts';
import { appendRunRow } from '../../record/append-run-row.ts';
import { judgeIds } from '../../record/judge/judge-ids.ts';
import { getHeadGoals } from '../../report/head/get-goal-check.ts';
import { readFinishResults } from '../../report/read-finish-files.ts';
import { readSessionLaunches, type SessionLaunch } from '../../state/read-session-launches.ts';
import type { RunStop } from '../active/judge-stop.ts';
import { stopReasons } from '../stop-reasons.ts';
import {
  type DirectionAsk,
  type DirectionInput,
  getDirectionCauses,
  getDirectionFacts,
  isDirectionDue,
} from './get-direction-facts.ts';
import { getReadyWork, type ReadyWork } from './get-ready-work.ts';
import { writeDirectionDiff } from './write-direction-diff.ts';

// No nudge: the stop goes on to its judgment.
interface NoNudge {
  readonly kind: 'none';
}

// A block with the reason the model reads and the line the screen shows,
// when there is one.
interface NudgeBlock {
  readonly kind: 'block';
  readonly reason: string;
  readonly notice: string | undefined;
}

// What the Stop hook gives the main agent at a stop: nothing, or a block
// that waits for the stop's finish check, the direction facts or a ready
// block, given by give, which writes its check row and gives nothing when a
// read or a write fails, but for the direction review and the plan, which
// the facts do without (giveFacts).
export type Nudge =
  | NoNudge
  | { readonly kind: 'due'; readonly give: () => NoNudge | NudgeBlock };

// The rows of a plan that has a Sub-plans or Slices table.
type PlanTable = Exclude<PlanRows, { readonly kind: 'none' }>;

// The run's finish list, the plan it is bound to, undefined with none, that
// plan's rows, undefined without a Sub-plans or Slices table, and the first
// line of why the plan could not be read, undefined when it could.
interface BoundPlanRead {
  readonly finish: ReadFinishList;
  readonly bound: BoundPlan | undefined;
  readonly plan: PlanTable | undefined;
  readonly cause: string | undefined;
}

const NONE: NoNudge = { kind: 'none' };
const CHECK = 'check';
const JUDGE = 'judge';
const HOUR = 'hour';
const HOUR_MS = 60 * 60 * 1000;
const PLAN_FILE = 'plan.md';

// The nudge at a stop of the session's active run, each block given only
// after the stop's finish check, since a finish list whose every item passes
// ends the run instead. First the direction facts (getDirectionFacts), when
// they are due (isDirectionDue): a block with the facts and the line the
// screen shows, and a direction check row written with the rows done and
// ready, whose ready rows no later block names again (giveFacts). Else a
// ready block that names the rows of the bound plan ready while nobody builds
// them (getReadyWork) that no check row of the run has named yet, with a
// ready check row written with the rows done and ready when it is given,
// when a launch is left in the session's budget and a launch of the run's
// session since its start names a plan id; nothing with no plan, no rows, no
// launch left, no such launch or no row left unnamed. Launches that cannot be
// read give nothing either way. A direction review that cannot be asked and a
// plan that cannot be read give the facts without them (giveFacts); every
// other error, in a read or in the write of a row, gives nothing, so the stop
// goes on to its judgment.
export function getNudge(runStop: RunStop, state: RunState): Nudge {
  try {
    return getRunNudge(runStop, state);
  } catch {
    return NONE;
  }
}

function getRunNudge(runStop: RunStop, state: RunState): Nudge {
  const { target, time } = runStop;
  const { runDirectory, startedAt } = state;
  const rows = readRunRows(runDirectory);
  const isDue = isDirectionDue(rows, startedAt, time);
  const bound = readBoundPlan(state);
  const { plan } = bound;

  if (plan === undefined && !isDue) {
    return NONE;
  }

  const read = readSessionLaunches(target.dataDir, target.sessionId);

  if (read.kind === 'unread') {
    return NONE;
  }

  const start = Date.parse(startedAt);
  const launches = read.launches.filter((launch) => Date.parse(launch.time) >= start);
  const work = plan === undefined ? undefined : getReadyWork(plan.rows, launches);

  if (isDue) {
    return {
      kind: 'due',
      give: () => giveSafely(() => giveFacts(runStop, state, { bound, work, launches })),
    };
  }

  return plan === undefined || work === undefined
    ? NONE
    : getReadyNudge(runStop, runDirectory, { plan, work, rows });
}

// The direction facts at the stop, read after its finish check, so they hold
// that check's results, and the direction check row written with the number
// of the last record row the facts read, before the judge row of their own
// review; the facts ask
// for a direction review too (askReview), and the check row records it, when
// they ask for one. A plan that cannot be read gives the facts without plan
// rows, and a review whose diff file or judge row cannot be written gives
// them without the review, each with a line that says so, and the check row
// is written, so the next try comes with the next facts.
function giveFacts(
  runStop: RunStop,
  state: RunState,
  { bound, work, launches }: {
    readonly bound: BoundPlanRead;
    readonly work: ReadyWork | undefined;
    readonly launches: readonly SessionLaunch[];
  },
): NudgeBlock {
  const { time } = runStop;
  const { runDirectory } = state;
  const input = {
    time,
    state,
    rows: readRunRows(runDirectory),
    plan: bound.plan,
    planCause: bound.cause,
    work,
    launches,
    results: readFinishResults(runDirectory),
  };
  let review: DirectionAsk | undefined;
  let reviewCause: string | undefined;

  try {
    review = askReview(runStop, state, { input, bound });
  } catch (error) {
    reviewCause = getFirstLine(error);
  }

  const facts = getDirectionFacts({ ...input, review, reviewCause });

  appendRunRow(runDirectory, {
    kind: CHECK,
    scope: 'direction',
    done: facts.done,
    ready: facts.ready,
    ...(review === undefined ? {} : { review: { id: review.id, causes: review.causes } }),
    read: input.rows.at(-1)?.n ?? 0,
  }, time);

  return { kind: 'block', reason: facts.reason, notice: facts.notice };
}

// The block give makes, or nothing when a read or a write in it throws.
function giveSafely(give: () => NudgeBlock): NoNudge | NudgeBlock {
  try {
    return give();
  } catch {
    return NONE;
  }
}

// The run's finish list, the plan it is bound to and that plan's rows; the
// rows undefined with no plan, a plan.md that does not exist or a plan with
// no Sub-plans or Slices table, and the plan and its rows undefined, with the
// cause, when the plan cannot be read.
function readBoundPlan(state: RunState): BoundPlanRead {
  const finish = readFinishList(state.runDirectory);
  let bound: BoundPlan | undefined;

  try {
    bound = getBoundPlan(state, finish.kind === 'list' ? finish.list : undefined);
  } catch (error) {
    return { finish, bound: undefined, plan: undefined, cause: getFirstLine(error) };
  }

  const planRows = bound?.text === undefined ? undefined : readPlanRows(bound.text);

  return {
    finish,
    bound,
    plan: planRows === undefined || planRows.kind === 'none' ? undefined : planRows,
    cause: undefined,
  };
}

// The direction review D<n> the facts ask for, n one past the run's asked
// direction reviews (readAskedReviews), with judge/D<n>.diff
// (writeDirectionDiff) and its judge row written: when 60 minutes have passed
// since the run's last direction review was asked, or since its start with
// none, the cause hour, or when the facts
// pass a threshold (getDirectionCauses) that the causes of the last review
// asked do not hold; each threshold passed is a cause of it, after hour. None
// when no launch is left in the session's budget, finish.json cannot be
// read or the goals of the handover hold none, read as the head reads them
// (getHeadGoals): revision 0's kept list, or finish.json in a record of an
// older version; the review judges the run against those goals.
function askReview(
  { target, time, env }: RunStop,
  state: RunState,
  { input, bound }: { readonly input: DirectionInput; readonly bound: BoundPlanRead },
): DirectionAsk | undefined {
  const { rows } = input;
  const { finish } = bound;
  const causes = getDirectionCauses(input);
  const reviews = readAskedReviews(rows);
  const lastReview = reviews.at(-1);
  const since = lastReview === undefined ? state.startedAt : String(lastReview.fields.time);
  const isHour = Date.parse(time) - Date.parse(since) >= HOUR_MS;
  const held = readAskedCauses(rows);

  if (!isHour && causes.every((cause) => held.has(cause))) {
    return undefined;
  }

  if (
    finish.kind !== 'list'
    || getHeadGoals({ goals: finish.list.goals, text: finish.text }, rows).length === 0
    || !hasLaunchLeft(target)
  ) {
    return undefined;
  }

  const id = `D${ String(new Set(reviews.map(({ fields }) => fields.item)).size + 1) }`;
  const first = rows.find(({ kind }) => kind === 'revision')?.fields.list;
  const plan = bound.bound;
  const { path, hash } = writeDirectionDiff(id, {
    state,
    list: finish.list,
    text: finish.text,
    start: typeof first === 'string' ? first : undefined,
    plan,
  }, env);

  appendRunRow(state.runDirectory, { kind: JUDGE, item: id, diff: path, hash }, time);

  return {
    id,
    causes: [...(isHour ? [HOUR] : []), ...causes],
    path,
    plan: plan?.text === undefined
      ? undefined
      : join(getPlansDirectory(state.projectRoot), plan.plan, PLAN_FILE),
  };
}

// The judge rows of the direction reviews the run asked for: each that a
// later check row's review names, so the judge row of a review whose check
// row could not be written, which the facts never gave, starts no hour and
// takes no id.
function readAskedReviews(rows: readonly StoredRow[]): StoredRow[] {
  return rows.filter(({ kind, fields }, index) => kind === JUDGE
    && typeof fields.item === 'string' && judgeIds.direction.test(fields.item)
    && rows.slice(index + 1).some((row) => row.kind === CHECK && isRecord(row.fields.review)
      && row.fields.review.id === fields.item));
}

// The causes the run's last asked direction review was asked for; none
// before the first.
function readAskedCauses(rows: readonly StoredRow[]): ReadonlySet<string> {
  const review = rows.findLast(({ kind, fields }) => kind === CHECK && isRecord(fields.review))
    ?.fields.review;
  const causes = isRecord(review) && Array.isArray(review.causes) ? review.causes : [];

  return new Set(causes.filter((cause): cause is string => typeof cause === 'string'));
}

function getReadyNudge(
  { target, time }: RunStop,
  runDirectory: string,
  { plan, work, rows }: {
    readonly plan: PlanTable;
    readonly work: ReadyWork;
    readonly rows: readonly StoredRow[];
  },
): Nudge {
  if (!hasLaunchLeft(target)) {
    return NONE;
  }

  if (work.kind === 'untold') {
    return NONE;
  }

  const named = readNamedIds(rows);
  const unnamed = work.ready.filter(({ id }) => !named.has(id));

  if (unnamed.length === 0) {
    return NONE;
  }

  return {
    kind: 'due',
    give: () => giveSafely(() => {
      appendRunRow(runDirectory, {
        kind: CHECK,
        scope: 'ready',
        done: work.done.map(({ label }) => label),
        ready: work.ready.map(({ label }) => label),
      }, time);

      return {
        kind: 'block',
        reason: stopReasons.ready(plan.kind, unnamed.map(({ label }) => label)),
        notice: undefined,
      };
    }),
  };
}

// Whether the session's launch limit leaves a launch; a limit that holds no
// whole number leaves none.
function hasLaunchLeft({ dataDir, sessionId }: RunStop['target']): boolean {
  const limit = readLimit(dataDir, sessionId);

  return limit.kind === 'value' && limit.value - countLaunches(dataDir, sessionId) >= 1;
}

// The plan ids the ready field of the run's check rows names, of either
// scope.
function readNamedIds(rows: readonly StoredRow[]): ReadonlySet<string> {
  return new Set(rows
    .filter(({ kind }) => kind === CHECK)
    .flatMap(({ fields }): readonly unknown[] => (Array.isArray(fields.ready) ? fields.ready : []))
    .flatMap((written) => {
      const id = typeof written === 'string' ? toPlanId(written) : undefined;

      return id === undefined ? [] : [id];
    }));
}
