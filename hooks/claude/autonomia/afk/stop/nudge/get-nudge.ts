import { readFinishList } from '../../../../shared/afk/record/read-finish-list.ts';
import { readRunRows, type StoredRow } from '../../../../shared/afk/record/read-run-rows.ts';
import type { RunState } from '../../../../shared/afk/state/read-run-state.ts';
import { countLaunches } from '../../../../shared/gates/launch/admit-launch.ts';
import { readLimit } from '../../../../../shared/settings/read-limit.ts';
import { readPlanRows, toPlanId } from '../../../plans/read-plan-rows.ts';
import { getBoundPlan } from '../../finish/read-plan-criteria.ts';
import { appendRunRow } from '../../record/append-run-row.ts';
import { readSessionLaunches } from '../../state/read-session-launches.ts';
import type { RunStop } from '../active/judge-stop.ts';
import { stopReasons } from '../stop-reasons.ts';
import { getReadyWork } from './get-ready-work.ts';

// What the Stop hook gives the main agent before it judges a stop: nothing,
// or a block with the reason the model reads and the line the screen shows,
// when there is one.
export type Nudge =
  | { readonly kind: 'none' }
  | { readonly kind: 'block'; readonly reason: string; readonly notice: string | undefined };

const NONE: Nudge = { kind: 'none' };
const CHECK = 'check';

// The nudge at a stop of the session's active run: a block that names the
// rows of the bound plan ready while nobody builds them (getReadyWork) that
// no check row of the run has named yet, and a ready check row written with
// the rows done and ready, when a launch is left in the session's budget and
// a launch of the run's session since its start names a plan id; nothing with
// no plan, no rows, no launch left, no such launch, launches that cannot be
// read or no row left unnamed. Every error, in a read or in the write of the
// check row, gives nothing, so the stop goes on to its judgment.
export function getNudge(runStop: RunStop, state: RunState): Nudge {
  try {
    return getReadyNudge(runStop, state);
  } catch {
    return NONE;
  }
}

function getReadyNudge({ target, time }: RunStop, state: RunState): Nudge {
  const { runDirectory, startedAt } = state;
  const read = readFinishList(runDirectory);
  const plan = getBoundPlan(state, read.kind === 'list' ? read.list : undefined);
  const planRows = plan?.text === undefined ? undefined : readPlanRows(plan.text);

  if (planRows === undefined || planRows.kind === 'none') {
    return NONE;
  }

  const { dataDir, sessionId } = target;
  const limit = readLimit(dataDir, sessionId);

  if (limit.kind !== 'value' || limit.value - countLaunches(dataDir, sessionId) < 1) {
    return NONE;
  }

  const launches = readSessionLaunches(dataDir, sessionId);

  if (launches.kind === 'unread') {
    return NONE;
  }

  const start = Date.parse(startedAt);
  const work = getReadyWork(
    planRows.rows,
    launches.launches.filter((launch) => Date.parse(launch.time) >= start),
  );

  if (work.kind === 'untold') {
    return NONE;
  }

  const named = readNamedIds(readRunRows(runDirectory));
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
    reason: stopReasons.ready(planRows.kind, unnamed.map(({ label }) => label)),
    notice: undefined,
  };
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
