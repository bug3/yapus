import { readLaunchLog } from '../../../gates/launch/admit-launch.ts';
import type { Target } from '../../settings/get-target.ts';
import { checkFinish, type FinishCheck } from '../finish/check-finish.ts';
import { formatFinishCheck } from '../finish/format-finish-check.ts';
import { getTreeStamp } from '../state/get-tree-stamp.ts';
import type { EndReason, RunState } from '../state/read-run-state.ts';
import { countUnchangedStops } from './count-unchanged-stops.ts';
import { stopReasons } from './stop-reasons.ts';
import { writeCurrentReport } from './write-current-report.ts';

// What a stop judged by the finish list comes to: the run ends, finished or
// held; the run was ended by another while the check ran; or the stop is
// blocked with the reason the model reads, and the first line of why the
// report could not be written, if it could not.
export type CheckAnswer =
  | { readonly kind: 'end'; readonly endReason: Extract<EndReason, 'finished' | 'held'> }
  | { readonly kind: 'ended' }
  | { readonly kind: 'block'; readonly reason: string; readonly unreported: string | undefined };

type Checked = Extract<FinishCheck, { kind: 'checked' }>;

// The stops in a row with no change after which the reason asks for
// another approach.
const UNCHANGED_STOPS = 3;
// The judge launches an item gets past the launch limit, and the line the
// launch gate logs for each, as hooks/claude/gates/launch/admit-launch.ts
// counts them.
const REVIEWS_PAST_LIMIT = 3;

// Runs the finish check of the session's active run at the ISO time:
// every item passing ends the run as finished, every failing item held as
// held. Otherwise the report is written as it stands and the stop is
// blocked with the check's lines, the reviewLimit line for a review item
// that has had its reviews past the launch limit, after three unchanged
// stops the line asking for another approach, and the reminder that a
// failure is work. A refused finish.json is blocked with its cause, as work to repair.
// A run another writer ended while the check ran is left as it ended.
export async function getCheckAnswer(
  state: RunState,
  target: Target,
  time: string,
): Promise<CheckAnswer> {
  const check = await checkFinish(state, { dataDir: target.dataDir, time });

  if (check.kind === 'checked' && check.isDone) {
    const isFinished = check.results.items.every(({ outcome }) => outcome === 'pass');

    return { kind: 'end', endReason: isFinished ? 'finished' : 'held' };
  }

  const report = writeCurrentReport(target, state.runId);

  if (report.kind === 'ended') {
    return { kind: 'ended' };
  }

  const seen = check.kind === 'checked'
    ? describeChecked(check)
    : `${ getTreeStamp(state.projectRoot) } ${ check.cause }`;
  const stops = countUnchangedStops(target, state.runId, seen);
  const lines = [
    ...(check.kind === 'checked'
      ? getCheckedLines(check, state, target)
      : [stopReasons.refused(check.cause)]),
    ...(stops >= UNCHANGED_STOPS ? [stopReasons.approach(stops)] : []),
    stopReasons.work,
  ];

  const unreported = report.kind === 'unreported' ? report.cause : undefined;

  return { kind: 'block', reason: lines.join('\n'), unreported };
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
    .filter(({ id }) => log.filter((line) => line === getJudgeLine(state.runId, id)).length
      >= REVIEWS_PAST_LIMIT)
    .map(({ id }) => stopReasons.reviewLimit(id));
}

function isDone(check: Checked, id: string): boolean {
  const outcome = check.results.items.find((result) => result.id === id)?.outcome;

  return outcome === 'pass' || outcome === 'held';
}

function getJudgeLine(runId: string, id: string): string {
  return `judge ${ runId } ${ id }`;
}
