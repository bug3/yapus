import { rmSync } from 'node:fs';
import { getFirstLine } from '../../../../shared/get-first-line.ts';
import type { Target } from '../../../shared/settings/get-target.ts';
import { getSettingPath } from '../../../shared/settings/resolve-setting.ts';
import { endRun } from '../command/words/end-run.ts';
import {
  type EndReason,
  readRunState,
  type ReadRunState,
  type RunState,
} from '../../../shared/afk/state/read-run-state.ts';
import { countCrashedStops, resetCrashedStops } from './count-crashed-stops.ts';
import { resetUnchangedStops } from './count-unchanged-stops.ts';
import { getCheckAnswer, getEndReasonWithoutWait } from './get-check-answer.ts';
import { getWaiting } from './get-waiting.ts';
import { markHeadGiven } from './mark-head-given.ts';
import { parseStopInput, type StopInput } from './parse-stop-input.ts';
import { stopReasons } from './stop-reasons.ts';
import { writeCurrentReport } from './write-current-report.ts';

export interface Input {
  readonly stdinText: string;
  // CLAUDE_PLUGIN_DATA, where the fallback count and the marker that a run
  // is active live.
  readonly pluginDataDir: string | undefined;
  // The state directory, where the session's run state lives.
  readonly dataDir: string | undefined;
  // The environment the report reads the default branches with.
  readonly env: NodeJS.ProcessEnv;
  readonly time: string;
}

// The stop is let through or blocked with the reason the model reads; the
// detail is a line for the hook's error log, which the model never reads.
export type StopAnswer =
  | { readonly kind: 'pass'; readonly detail: string | undefined }
  | { readonly kind: 'block'; readonly reason: string; readonly detail: string | undefined };

// A stop of the session's run: what the input says, where the run's state
// lives, the plugin's data directory, the environment the report reads the
// default branches with, and the ISO time.
interface RunStop {
  readonly stop: StopInput;
  readonly target: Target;
  readonly pluginDataDir: string;
  readonly env: NodeJS.ProcessEnv;
  readonly time: string;
}

type StopState = ReadRunState | { readonly kind: 'unreadable'; readonly cause: string };

const PASS: StopAnswer = { kind: 'pass', detail: undefined };
const PLAN_MODE = 'plan';
// The count of blocks the registered command's fallback printed in a row
// when run.sh failed: <pluginDataDir>/afk-stop-fallbacks. Its absence is 0.
const FALLBACKS_NAME = 'afk-stop-fallbacks';
// The crashes in a row that block, as many as the fallback's blocks.
const CRASH_BLOCKS = 3;
const NOT_A_STOP = 'stdin is not a Stop or StopFailure input with session_id; the stop is let '
  + 'through';

// The stop hook's answer, on Stop and StopFailure alike. Each run sets
// the registered command's fallback count to 0. With no data dir, no run, an
// ended run or a state that cannot be read the stop passes. StopFailure,
// which no hook can continue, writes the report as it stands and changes
// nothing else.
// In a run, in this order: while the person has switched the session to
// plan mode the report is written as it stands and the stop passes;
// past the deadline, compared strictly as the door compares it, the run
// ends as time-limit, unless a background subagent runs, which keeps it
// active; while a background subagent or workflow runs the report is
// written as it stands and the stop passes, since the task's completion
// starts a new turn; while the run waits for the person on a last finish
// check that still stands (getWaiting) the report is written as it stands
// and the stop passes with no check, so the run stays open until the
// person's next line or its deadline; while only a background shell task
// runs the finish check runs, with no wait for another check of the run, and
// ends the run when it is done, since a shell task that never ends starts no
// turn, and otherwise the stop passes as with a subagent, as a wait when the
// check finds the run waiting (isWaitingOn); else the finish check decides,
// and a check whose every item passes, is held or is asked, one asked, lets
// the stop pass as a wait too. A stop that passes as a wait starts the count
// of unchanged stops again (resetUnchangedStops).
// A workflow or shell task counts before the deadline only: one
// that outlives the deadline lets the run end as time-limit at the first
// stop after it, and a workflow that never ends starts no turn, so the run
// stays active, its report written, until the stop of a later turn past the
// deadline, such as the person's next message, ends it as time-limit, or
// the person types /afk off. Every end goes through
// endRun, which puts the launch limit back and takes the marker away, and
// blocks once with the report's head; the next stop finds the run ended and
// passes. A crash blocks with its cause while the run is active
// and before its deadline, at most CRASH_BLOCKS stops in a row, and passes
// otherwise, so no crash loops past the deadline or for hours before it; a
// stop answered with no crash sets the count of crashes to 0 when it can.
export async function getStopAnswer(input: Input): Promise<StopAnswer> {
  const { pluginDataDir, dataDir, env, time } = input;

  if (pluginDataDir === undefined || dataDir === undefined || dataDir === '') {
    return PASS;
  }

  const stop = parseStopInput(input.stdinText);
  const read = stop === undefined ? undefined : readStopState(dataDir, stop.sessionId);

  if (stop === undefined || read?.kind !== 'run' || read.state.endedAt !== undefined) {
    resetFallbacks(pluginDataDir);

    if (stop !== undefined) {
      resetCrashedStops({ dataDir, sessionId: stop.sessionId });
    }

    return getIdleAnswer(read);
  }

  const target = { dataDir, sessionId: stop.sessionId };
  const runStop: RunStop = { stop, target, pluginDataDir, env, time };

  // The fallback reset is judged with the stop, so a reset that throws in an
  // active run before its deadline blocks as any crash does.
  try {
    resetFallbacks(pluginDataDir);

    const answer = await judgeStop(runStop, read.state);

    resetCrashedStops(runStop.target);

    return answer;
  } catch (error) {
    return getCrashAnswer(runStop, getFirstLine(error));
  }
}

// The session's run state, or the first line of why the file that exists
// cannot be read, so the fallback count is still reset before the stop
// passes.
function readStopState(dataDir: string, sessionId: string): StopState {
  try {
    return readRunState(dataDir, sessionId);
  } catch (error) {
    return { kind: 'unreadable', cause: getFirstLine(error) };
  }
}

// The answer with no active run to judge: no stop in the input, no run, a
// state that is not valid or cannot be read, or an ended run.
function getIdleAnswer(read: StopState | undefined): StopAnswer {
  switch (read?.kind) {
    case undefined:
      return { kind: 'pass', detail: NOT_A_STOP };
    case 'invalid':
      return {
        kind: 'pass',
        detail: `${ read.path } is not a run state; the stop is let through`,
      };
    case 'unreadable':
      return {
        kind: 'pass',
        detail: `the run state cannot be read: ${ read.cause }; the stop is let through`,
      };
    case 'absent':
    case 'run':
      return PASS;
  }
}

function resetFallbacks(pluginDataDir: string): void {
  rmSync(getSettingPath(pluginDataDir, FALLBACKS_NAME), { force: true });
}

async function judgeStop(runStop: RunStop, state: RunState): Promise<StopAnswer> {
  const { stop, target, env, time } = runStop;

  if (stop.event === 'StopFailure' || stop.permissionMode === PLAN_MODE) {
    return passWithReport(target, state, env);
  }

  if (isPastDeadline(state, time)) {
    return stop.isSubagentRunning
      ? waitForSubagent(target, state, env)
      : end(runStop, 'time-limit');
  }

  if (stop.isSubagentRunning || stop.isWorkflowRunning) {
    return passWithReport(target, state, env);
  }

  if (getWaiting(state)) {
    resetUnchangedStops(target, state.runId);

    return passWithReport(target, state, env);
  }

  if (stop.isShellRunning) {
    const endReason = await getEndReasonWithoutWait(state, runStop);

    if (endReason === 'wait') {
      resetUnchangedStops(target, state.runId);
    }

    return endReason === undefined || endReason === 'wait'
      ? passWithReport(target, state, env)
      : end(runStop, endReason);
  }

  const answer = await getCheckAnswer(state, runStop);

  switch (answer.kind) {
    case 'end':
      return end(runStop, answer.endReason);
    case 'ended':
      return PASS;
    case 'wait':
      resetUnchangedStops(target, state.runId);

      return { kind: 'pass', detail: describeUnreported(answer.unreported) };

    case 'block': {
      const { reason, unreported } = answer;

      return { kind: 'block', reason, detail: describeUnreported(unreported) };
    }
  }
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
        ? { kind: 'block', reason: stopReasons.waiting(report.head), detail: undefined }
        : PASS;
    case 'unreported':
      return { kind: 'pass', detail: describeUnreported(report.cause) };
    case 'ended':
      return PASS;
  }
}

// Ends the run for the reason and blocks once with the report's head, or
// with the cause when the report cannot be written; a run another hook
// ended meanwhile passes.
function end({ target, pluginDataDir, env, time }: RunStop, endReason: EndReason): StopAnswer {
  const ended = endRun(target, { pluginDataDir, time, endReason, env });

  switch (ended.kind) {
    case 'ended':
      return { kind: 'block', reason: stopReasons.ended(ended.head), detail: undefined };
    case 'unreported':
      return {
        kind: 'block',
        reason: stopReasons.unreported(ended.cause),
        detail: describeUnreported(ended.cause),
      };
    case 'none':
      return PASS;
    case 'invalid':
      return { kind: 'pass', detail: `${ ended.path } is not a run state; the run is not ended` };
  }
}

// A crash blocks only a Stop of a run still active before its deadline, as
// the state reads again after the crash, and at most CRASH_BLOCKS of them in
// a row, as the registered command's fallback blocks; else, or when the
// state or the count cannot be read, the stop passes and the run stays as it
// is.
function getCrashAnswer({ stop, target, time }: RunStop, cause: string): StopAnswer {
  const detail = `crashed: ${ cause }; fix the hook`;
  let read: ReadRunState | undefined;

  try {
    read = readRunState(target.dataDir, target.sessionId);
  } catch {
    read = undefined;
  }

  const isActive = read?.kind === 'run' && read.state.endedAt === undefined
    && !isPastDeadline(read.state, time);

  if (stop.event !== 'Stop' || !isActive) {
    return { kind: 'pass', detail };
  }

  const crashes = countCrashedStops(target);

  if (crashes === undefined) {
    return {
      kind: 'pass',
      detail: `crashed: ${ cause }; the count of crashes in a row cannot be kept, so the stop `
        + 'is let through and the run stays active; fix the hook',
    };
  }

  return crashes > CRASH_BLOCKS
    ? {
      kind: 'pass',
      detail: `crashed: ${ cause }; ${ String(crashes) } crashes in a row, so the stop is let `
        + 'through and the run stays active; fix the hook',
    }
    : { kind: 'block', reason: stopReasons.crashed(cause), detail };
}

function isPastDeadline(state: RunState, time: string): boolean {
  return Date.parse(time) > Date.parse(state.deadline);
}

function describeUnreported(cause: string | undefined): string | undefined {
  return cause === undefined ? undefined : `the report cannot be written: ${ cause }`;
}
