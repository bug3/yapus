import { readFinishList } from '../../../../shared/afk/record/read-finish-list.ts';
import { readRunRows, type StoredRow } from '../../../../shared/afk/record/read-run-rows.ts';
import type { RunState } from '../../../../shared/afk/state/read-run-state.ts';
import { countLaunches } from '../../../../shared/gates/launch/admit-launch.ts';
import { readLimit } from '../../../../../shared/settings/read-limit.ts';
import { type PlanRows, readPlanRows, toPlanId } from '../../../plans/read-plan-rows.ts';
import { getBoundPlan } from '../../finish/read-plan-criteria.ts';
import { appendRunRow } from '../../record/append-run-row.ts';
import { readFinishResults } from '../../report/read-finish-files.ts';
import { readSessionLaunches } from '../../state/read-session-launches.ts';
import type { RunStop } from '../active/judge-stop.ts';
import { stopReasons } from '../stop-reasons.ts';
import { getDirectionFacts, isDirectionDue } from './get-direction-facts.ts';
import { getReadyWork, type ReadyWork } from './get-ready-work.ts';

// What the Stop hook gives the main agent before it judges a stop: nothing,
// or a block with the reason the model reads and the line the screen shows,
// when there is one.
export type Nudge =
  | { readonly kind: 'none' }
  | { readonly kind: 'block'; readonly reason: string; readonly notice: string | undefined };

// The rows of a plan that has a Sub-plans or Slices table.
type PlanTable = Exclude<PlanRows, { readonly kind: 'none' }>;

const NONE: Nudge = { kind: 'none' };
const CHECK = 'check';

// The nudge at a stop of the session's active run. First the direction
// facts (getDirectionFacts), when they are due (isDirectionDue): a block with
// the facts and the line the screen shows, and a direction check row written
// with the rows done and ready, whose ready rows no later block names again.
// Else a block that names the rows of the bound plan ready while nobody
// builds them (getReadyWork) that no check row of the run has named yet, and
// a ready check row written with the rows done and ready, when a launch is
// left in the session's budget and a launch of the run's session since its
// start names a plan id; nothing with no plan, no rows, no launch left, no
// such launch or no row left unnamed. Launches that cannot be read give
// nothing either way. Every error, in a read or in the write of the check
// row, gives nothing, so the stop goes on to its judgment.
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
  const plan = readBoundPlanRows(state);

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
    const facts = getDirectionFacts({
      time,
      state,
      rows,
      plan,
      work,
      launches,
      results: readFinishResults(runDirectory),
    });

    appendRunRow(runDirectory, {
      kind: CHECK,
      scope: 'direction',
      done: facts.done,
      ready: facts.ready,
    }, time);

    return { kind: 'block', reason: facts.reason, notice: facts.notice };
  }

  return plan === undefined || work === undefined
    ? NONE
    : getReadyNudge(runStop, runDirectory, { plan, work, rows });
}

// The rows of the run's bound plan; undefined with no plan, a plan.md that
// does not exist or a plan with no Sub-plans or Slices table.
function readBoundPlanRows(state: RunState): PlanTable | undefined {
  const read = readFinishList(state.runDirectory);
  const plan = getBoundPlan(state, read.kind === 'list' ? read.list : undefined);
  const planRows = plan?.text === undefined ? undefined : readPlanRows(plan.text);

  return planRows === undefined || planRows.kind === 'none' ? undefined : planRows;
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
