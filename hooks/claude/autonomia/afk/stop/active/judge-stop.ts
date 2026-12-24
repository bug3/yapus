import type { Target } from '../../../../../shared/settings/get-target.ts';
import { endRun } from '../../command/words/end-run.ts';
import type { RunState } from '../../../../shared/afk/state/read-run-state.ts';
import { type ClaudeRunner, readWeeklyLimit } from '../../limit/read-weekly-limit.ts';
import { appendRunRow } from '../../record/append-run-row.ts';
import { resetUnchangedStops } from '../count-unchanged-stops.ts';
import { getCheckAnswer, getEndReasonWithoutWait } from '../get-check-answer.ts';
import { getWaiting } from '../get-waiting.ts';
import { isPastDeadline } from '../is-past-deadline.ts';
import { markHeadGiven } from './mark-head-given.ts';
import { writeWait } from './write-wait.ts';
import { getNudge } from '../nudge/get-nudge.ts';
import type { StopInput } from '../parse-stop-input.ts';
import { getEndNotice, type StopEndReason, stopReasons } from '../stop-reasons.ts';
import { writeCurrentReport } from '../write-current-report.ts';

// The stop is let through or blocked with the reason the model reads; the
// detail is a line for the hook's error log, which the model never reads, and
// the notice what the person sees on screen, set only on the block of the stop
// that ends the run, on the block with the run's direction facts and on each
// stop that passes as a wait.
export type StopAnswer =
  | {
    readonly kind: 'pass';
    readonly detail: string | undefined;
    readonly notice?: string | undefined;
  }
  | {
    readonly kind: 'block';
    readonly reason: string;
    readonly detail: string | undefined;
    readonly notice: string | undefined;
  };

// A stop of the session's run: what the input says, where the run's state
// lives, the plugin's data directory, the environment the report reads the
// default branches with, the ISO time, and the runner the weekly limit is
// read with when the stop ends the run, none for no reading.
export interface RunStop {
  readonly stop: StopInput;
  readonly target: Target;
  readonly pluginDataDir: string;
  readonly env: NodeJS.ProcessEnv;
  readonly time: string;
  readonly readLimit?: ClaudeRunner | undefined;
}

const PASS: StopAnswer = { kind: 'pass', detail: undefined };
const NONE = { kind: 'none' } as const;
const PLAN_MODE = 'plan';

// The answer to a stop of the active run in the order get-stop-answer.ts describes.
export async function judgeStop(runStop: RunStop, state: RunState): Promise<StopAnswer> {
  const { stop, target, env, time } = runStop;

  if (stop.event === 'StopFailure' || stop.permissionMode === PLAN_MODE) {
    return passWithReport(target, state, env);
  }

  if (isPastDeadline(state, time)) {
    return stop.isSubagentRunning
      ? waitForSubagent(target, state, env)
      : end(runStop, state, 'time-limit');
  }

  const nudge = getNudge(runStop, state);

  if (stop.isSubagentRunning || stop.isWorkflowRunning) {
    const given = nudge.kind === 'due' ? nudge.give() : NONE;

    return given.kind === 'block'
      ? { ...given, detail: undefined }
      : passWithReport(target, state, env);
  }

  if (nudge.kind !== 'due' && getWaiting(state)) {
    return wait(runStop, state, passWithReport(target, state, env));
  }

  if (stop.isShellRunning) {
    const endReason = await getEndReasonWithoutWait(state, runStop);

    if (endReason === 'wait') {
      return wait(runStop, state, passWithReport(target, state, env));
    }

    const given = endReason === undefined && nudge.kind === 'due' ? nudge.give() : NONE;

    if (given.kind === 'block') {
      return { kind: 'block', reason: given.reason, detail: undefined, notice: given.notice };
    }

    return endReason === undefined
      ? passWithReport(target, state, env)
      : end(runStop, state, endReason);
  }

  const answer = await getCheckAnswer(state, runStop);

  switch (answer.kind) {
    case 'end':
      return end(runStop, state, answer.endReason);
    case 'ended':
      return PASS;
    case 'wait':
      return wait(runStop, state, {
        kind: 'pass', detail: describeUnreported(answer.unreported),
      });

    case 'block': {
      const given = nudge.kind === 'due' ? nudge.give() : NONE;

      return {
        kind: 'block',
        reason: given.kind === 'block' ? `${ answer.reason }\n${ given.reason }` : answer.reason,
        detail: describeUnreported(answer.unreported),
        notice: given.kind === 'block' ? given.notice : undefined,
      };
    }
  }
}

// The stop that lets a waiting run rest: the count of unchanged stops starts
// again, and the person sees what the run waits for.
function wait({ target, time }: RunStop, state: RunState, pass: StopAnswer): StopAnswer {
  resetUnchangedStops(target, state.runId);

  return { ...pass, notice: writeWait(state.runDirectory, time) };
}

function passWithReport(target: Target, state: RunState, env: NodeJS.ProcessEnv): StopAnswer {
  const report = writeCurrentReport(target, { runId: state.runId, env });

  return {
    kind: 'pass',
    detail: describeUnreported(report.kind === 'unreported' ? report.cause : undefined),
  };
}

// Past the deadline while a background subagent runs the run stays
// active, so the door goes on refusing every call but a handback, and the
// subagent's later calls and the turn its completion starts stay guarded.
// The report is written as it stands under the time-limit end, and the stop
// is blocked with its head once for each head, so a subagent that never
// ends leaves the head as the session's last message and the stop after it
// passes. A report that cannot be written gives no head and passes.
function waitForSubagent(target: Target, state: RunState, env: NodeJS.ProcessEnv): StopAnswer {
  const report = writeCurrentReport(target, { runId: state.runId, env, endReason: 'time-limit' });

  switch (report.kind) {
    case 'written':
      return markHeadGiven(target, state.runId, report.head)
        ? {
          kind: 'block',
          reason: stopReasons.waiting(report.head),
          detail: undefined,
          notice: undefined,
        }
        : PASS;
    case 'unreported':
      return { kind: 'pass', detail: describeUnreported(report.cause) };
    case 'ended':
      return PASS;
  }
}

// Writes the weekly limit's end reading (writeEndLimit), then ends the run
// for the reason and blocks once with the report's head, or with the cause
// when the report cannot be written, each with the notice that the run has
// ended; a run another hook ended meanwhile passes, and so does a stop whose
// session has another run active by then, which stays active.
function end(runStop: RunStop, state: RunState, endReason: StopEndReason): StopAnswer {
  const { target, pluginDataDir, env, time } = runStop;

  writeEndLimit(runStop, state);
  const ended = endRun(target, { pluginDataDir, time, endReason, env, runId: state.runId });

  switch (ended.kind) {
    case 'ended':
      return {
        kind: 'block',
        reason: stopReasons.ended(ended.head),
        detail: undefined,
        notice: getEndNotice(endReason),
      };
    case 'unreported':
      return {
        kind: 'block',
        reason: stopReasons.unreported(ended.cause),
        detail: describeUnreported(ended.cause),
        notice: getEndNotice(endReason),
      };
    case 'none':
      return PASS;
    case 'invalid':
      return { kind: 'pass', detail: `${ ended.path } is not a run state; the run is not ended` };
  }
}

// Writes the end limit row before the run ends, so the report's head shows
// it: the lines claude -p /usage prints through the stop's runner, or why
// none was read. No runner, nested sessions off or a login not on the
// subscription make no reading, which readWeeklyLimit tells by never calling
// the runner, and no row. A failure of the write, as each failure of the
// reading, leaves the run to end.
function writeEndLimit({ readLimit, time }: RunStop, state: RunState): void {
  if (readLimit === undefined) {
    return;
  }

  let runs = 0;

  try {
    const reading = readWeeklyLimit(state, (args, timeoutMs) => {
      runs += 1;

      return readLimit(args, timeoutMs);
    });
    const phase = 'end';

    if (runs > 0) {
      appendRunRow(
        state.runDirectory,
        reading.kind === 'read'
          ? { kind: 'limit', phase, lines: reading.lines }
          : { kind: 'limit', phase, cause: reading.cause },
        time,
      );
    }
  } catch {
    // The run ends either way; the head then reads the end as not recorded.
  }
}

function describeUnreported(cause: string | undefined): string | undefined {
  return cause === undefined ? undefined : `the report cannot be written: ${ cause }`;
}
