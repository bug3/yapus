import type { Target } from '../../../../../shared/settings/get-target.ts';
import { endRun } from '../../command/words/end-run.ts';
import type { RunState } from '../../../../shared/afk/state/read-run-state.ts';
import { type ClaudeRunner, readWeeklyLimit } from '../../limit/read-weekly-limit.ts';
import { appendRunRow } from '../../record/append-run-row.ts';
import { resetUnchangedStops } from '../count-unchanged-stops.ts';
import {
  type CheckAnswer,
  getCheckAnswer,
  getEndReasonWithoutWait,
} from '../get-check-answer.ts';
import { getWaiting } from '../get-waiting.ts';
import { isPastDeadline } from '../is-past-deadline.ts';
import { markHeadGiven } from './mark-head-given.ts';
import { getNudge, type Nudge } from '../nudge/get-nudge.ts';
import type { StopInput } from '../parse-stop-input.ts';
import { getEndNotice, type StopEndReason, stopReasons } from '../stop-reasons.ts';
import { writeCurrentReport } from '../write-current-report.ts';

// The stop is let through or blocked with the reason the model reads; the
// detail is a line for the hook's error log, which the model never reads, and
// the notice a line the person sees once on screen, set only on the block of
// the stop that ends the run and on the block with the run's direction facts.
export type StopAnswer =
  | { readonly kind: 'pass'; readonly detail: string | undefined }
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

// The answer to a stop of the session's active run, in the order
// get-stop-answer.ts describes, but for the nudge: when it has a block due,
// the direction facts or a ready block, the finish check runs first, whatever
// background task runs, and getDueAnswer decides with its answer; while only
// a shell task runs it is the check that waits for no other check, and the
// block is given when that check finds an item failing, finish.json refused
// or another check running.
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
  // A due block waits for the finish check, which then runs whatever runs.
  const isDue = nudge.kind === 'due';

  if (!isDue && (stop.isSubagentRunning || stop.isWorkflowRunning)) {
    return passWithReport(target, state, env);
  }

  if (!isDue && getWaiting(state)) {
    resetUnchangedStops(target, state.runId);

    return passWithReport(target, state, env);
  }

  if (stop.isShellRunning && !stop.isSubagentRunning && !stop.isWorkflowRunning) {
    const endReason = await getEndReasonWithoutWait(state, runStop);

    if (endReason === 'wait') {
      resetUnchangedStops(target, state.runId);
    }

    const given = endReason === undefined && nudge.kind === 'due' ? nudge.give() : NONE;

    if (given.kind === 'block') {
      return { kind: 'block', reason: given.reason, detail: undefined, notice: given.notice };
    }

    return endReason === undefined || endReason === 'wait'
      ? passWithReport(target, state, env)
      : end(runStop, state, endReason);
  }

  const answer = await getCheckAnswer(state, runStop);
  const due = nudge.kind === 'due' ? getDueAnswer(runStop, state, { nudge, answer }) : undefined;

  if (due !== undefined) {
    return due;
  }

  switch (answer.kind) {
    case 'end':
      return end(runStop, state, answer.endReason);
    case 'ended':
      return PASS;
    case 'wait':
      resetUnchangedStops(target, state.runId);

      return { kind: 'pass', detail: describeUnreported(answer.unreported) };

    case 'block': {
      const { reason, unreported } = answer;

      return { kind: 'block', reason, detail: describeUnreported(unreported), notice: undefined };
    }
  }
}

// The answer to a stop at which the nudge has a block due, after the stop's
// finish check, or undefined when the check answers it as the last step of
// the order does. The finish list is what the person handed over: a check
// that is done gives no block of the nudge and ends the run, as the last step
// does, unless a background subagent or workflow runs, since the door would
// stop guarding its later calls: then the stop passes with the report, as
// with such a task, and the run ends at a later stop with no such task. A run
// another hook ended is left as it ended, and a run that waits for the
// person passes as a waiting run's stop does, with no block of the nudge.
// Otherwise the nudge's block is given after the check's own reason, so the
// main agent still reads what fails; when it gives nothing the check's
// own answer stands, the stop passing with the report while a background
// task runs, so the check never runs twice at one stop.
function getDueAnswer(
  runStop: RunStop,
  state: RunState,
  { nudge, answer }: {
    readonly nudge: Extract<Nudge, { readonly kind: 'due' }>;
    readonly answer: CheckAnswer;
  },
): StopAnswer | undefined {
  const { stop, target, env } = runStop;
  const isRunning = stop.isSubagentRunning || stop.isWorkflowRunning;

  switch (answer.kind) {
    case 'end':
      return isRunning ? passWithReport(target, state, env) : undefined;
    case 'ended':
    case 'wait':
      return undefined;
    case 'block':
      break;
  }

  const given = nudge.give();

  if (given.kind === 'block') {
    return {
      kind: 'block',
      reason: `${ answer.reason }\n${ given.reason }`,
      detail: describeUnreported(answer.unreported),
      notice: given.notice,
    };
  }

  return isRunning ? passWithReport(target, state, env) : undefined;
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
