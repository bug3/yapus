import {
  formatJudgeLine,
  MAX_JUDGE_LAUNCHES,
  readLaunchLog,
} from '../../../shared/gates/launch/admit-launch.ts';
import type { Target } from '../../../../shared/settings/get-target.ts';
import { checkFinish, type FinishCheck } from '../finish/check-finish.ts';
import { formatFinishCheck } from '../finish/format-finish-check.ts';
import { LONGEST_CHECK_MS } from '../finish/with-finish-lock.ts';
import { DONE_OUTCOMES } from '../../../../shared/afk/finish-limits.ts';
import { getTreeStamp } from '../../../../shared/afk/restore/get-tree-stamp.ts';
import type { EndReason, RunState } from '../../../shared/afk/state/read-run-state.ts';
import { countUnchangedStops } from './count-unchanged-stops.ts';
import { isWaitingOn } from './get-waiting.ts';
import { stopReasons } from './stop-reasons.ts';
import { writeCurrentReport } from './write-current-report.ts';

// What a stop judged by the finish list comes to: the run ends, finished or
// held; the run was ended by another while the check ran; the run waits for
// the person, and the stop passes; or the stop is blocked with the reason the
// model reads. A wait and a block carry the first line of why the report
// could not be written, if it could not.
export type CheckAnswer =
  | { readonly kind: 'end'; readonly endReason: DoneReason }
  | { readonly kind: 'ended' }
  | { readonly kind: 'wait'; readonly unreported: string | undefined }
  | { readonly kind: 'block'; readonly reason: string; readonly unreported: string | undefined };

// Where the run's state lives, the ISO time of the stop, and the environment
// the report reads the default branches with.
export interface CheckStop {
  readonly target: Target;
  readonly time: string;
  readonly env: NodeJS.ProcessEnv;
}

type Checked = Extract<FinishCheck, { kind: 'checked' }>;

// Why a run whose finish check is done ends.
type DoneReason = Extract<EndReason, 'finished' | 'held'>;

// The stops in a row with no change after which the reason asks for
// another approach.
export const UNCHANGED_STOPS = 3;

const MS_PER_SECOND = 1000;
// The Stop hook's timeout, as plugins/autonomia/hooks/hooks.json registers it.
const STOP_TIMEOUT_MS = 3600 * MS_PER_SECOND;
// Room inside the timeout for the hook's start, the report and its answer.
const MARGIN_MS = 300 * MS_PER_SECOND;
// How long from its time a stop waits for another finish check of the run:
// what leaves room for its own check inside the timeout.
const STOP_WAIT_MS = STOP_TIMEOUT_MS - LONGEST_CHECK_MS - MARGIN_MS;
// An epoch time always past: a check given it is busy at once when another
// check of the run runs.
const NO_WAIT = 0;

// Runs the finish check of the session's active run at the ISO time: every
// item passing ends the run as finished, every failing item held as held.
// Otherwise the report is written as it stands; every item passing, held or
// asked with one asked is a wait (isWaitingOn), which counts no unchanged
// stop; else the stop is blocked with the check's lines, the reviewLimit line
// for a review item that has had its reviews past the launch limit, after
// UNCHANGED_STOPS unchanged stops the line asking for another approach, and
// the reminder that a failure is work. A refused finish.json is blocked with
// its cause, as work to repair. Another check of the run that still runs
// STOP_WAIT_MS after the stop's time blocks the stop with no check of its own
// and the busy line, so the hook never passes its timeout waiting. A run
// another writer ended while the check ran is left as it ended. The report
// reads the default branches with the stop's env.
export async function getCheckAnswer(state: RunState, stop: CheckStop): Promise<CheckAnswer> {
  const { target, time, env } = stop;
  const check = await checkFinish(state, {
    dataDir: target.dataDir,
    time,
    waitUntil: Date.parse(time) + STOP_WAIT_MS,
  });
  const endReason = getEndReason(check);

  if (endReason !== undefined) {
    return { kind: 'end', endReason };
  }

  const report = writeCurrentReport(target, { runId: state.runId, env });

  if (report.kind === 'ended') {
    return { kind: 'ended' };
  }

  const unreported = report.kind === 'unreported' ? report.cause : undefined;

  if (check.kind === 'busy') {
    return { kind: 'block', reason: stopReasons.busy, unreported };
  }

  if (isWaiting(check)) {
    return { kind: 'wait', unreported };
  }

  const seen = check.kind === 'checked'
    ? describeChecked(check)
    : `${ getTreeStamp(state.workRoot) } ${ check.cause }`;
  const stops = countUnchangedStops(target, state.runId, seen);
  const lines = [
    ...(check.kind === 'checked'
      ? getCheckedLines(check, state, target)
      : [stopReasons.refused(check.cause)]),
    ...(stops >= UNCHANGED_STOPS ? [stopReasons.approach(stops)] : []),
    stopReasons.work,
  ];

  return { kind: 'block', reason: lines.join('\n'), unreported };
}

// Runs the finish check of the session's active run at the ISO time, for a
// stop the hook lets through unless the check is done, and gives why the
// run ends: finished, held, wait when the run waits for the person
// (isWaitingOn), or undefined when an item fails, finish.json is refused or
// another check of the run runs, which it does not wait for. It writes no
// report and counts no unchanged stop.
export async function getEndReasonWithoutWait(
  state: RunState,
  { target, time }: CheckStop,
): Promise<DoneReason | 'wait' | undefined> {
  const check = await checkFinish(state, { dataDir: target.dataDir, time, waitUntil: NO_WAIT });

  return getEndReason(check) ?? (isWaiting(check) ? 'wait' : undefined);
}

// Finished when every item passes, held when every failing item is held,
// else undefined.
function getEndReason(check: FinishCheck): DoneReason | undefined {
  if (check.kind !== 'checked' || !check.isDone) {
    return undefined;
  }

  return check.results.items.every(({ outcome }) => outcome === 'pass') ? 'finished' : 'held';
}

function isWaiting(check: FinishCheck): boolean {
  return check.kind === 'checked'
    && isWaitingOn(check.results.items.map(({ outcome }) => outcome));
}

// The tree stamp and each item's outcome and exit code, the facts of a check
// that tell one stop from the next; the output tail is left out, since a
// command can print another time or order on every run.
function describeChecked(check: Checked): string {
  const { stamp, items } = check.results;

  return JSON.stringify({
    stamp,
    items: items.map(({ id, outcome, exitCode }) => ({ id, outcome, exitCode })),
  });
}

// The finish check's lines as the finish command prints them, then the
// reviewLimit line for each review item whose reviews past the limit are
// used up.
function getCheckedLines(check: Checked, state: RunState, target: Target): string[] {
  return [
    stopReasons.goOn,
    formatFinishCheck(check).trimEnd(),
    ...getReviewLimitLines(check, state, target),
  ];
}

// The reviewLimit line for each failing review item whose judge launches
// past the launch limit are used up in this run, counted from the launch
// log.
function getReviewLimitLines(check: Checked, state: RunState, target: Target): string[] {
  const log = readLaunchLog(target.dataDir, target.sessionId);

  return check.list.items
    .filter(({ id, check: itemCheck }) => itemCheck.kind === 'review' && !isDone(check, id))
    .filter(({ id }) => log.filter((line) => line === formatJudgeLine(state.runId, id)).length
      >= MAX_JUDGE_LAUNCHES)
    .map(({ id }) => stopReasons.reviewLimit(id, MAX_JUDGE_LAUNCHES));
}

function isDone(check: Checked, id: string): boolean {
  const outcome = check.results.items.find((result) => result.id === id)?.outcome;

  return outcome !== undefined && DONE_OUTCOMES.has(outcome);
}
