import { rmSync } from 'node:fs';
import { getFirstLine } from '../../../../shared/get-first-line.ts';
import type { Target } from '../../settings/get-target.ts';
import { getSettingPath } from '../../settings/resolve-setting.ts';
import { endRun } from '../command/words/end-run.ts';
import {
  type EndReason,
  readRunState,
  type ReadRunState,
  type RunState,
} from '../state/read-run-state.ts';
import { getCheckAnswer } from './get-check-answer.ts';
import { markHeadGiven } from './mark-head-given.ts';
import { parseStopInput, type StopInput } from './parse-stop-input.ts';
import { stopReasons } from './stop-reasons.ts';
import { writeCurrentReport } from './write-current-report.ts';

export interface Input {
  readonly stdinText: string;
  // CLAUDE_PLUGIN_DATA, where the session's run state lives.
  readonly dataDir: string | undefined;
  readonly time: string;
}

// The stop is let through or blocked with the reason the model reads; the
// detail is a line for the hook's error log, which the model never reads.
export type StopAnswer =
  | { readonly kind: 'pass'; readonly detail: string | undefined }
  | { readonly kind: 'block'; readonly reason: string; readonly detail: string | undefined };

// A stop of the session's run: what the input says, where the run's state
// lives, and the ISO time.
interface RunStop {
  readonly stop: StopInput;
  readonly target: Target;
  readonly time: string;
}

type StopState = ReadRunState | { readonly kind: 'unreadable'; readonly cause: string };

const PASS: StopAnswer = { kind: 'pass', detail: undefined };
const PLAN_MODE = 'plan';
// The count of blocks the registered command's fallback printed in a row
// when run.sh failed (W3): <dataDir>/afk-stop-fallbacks. Its absence is 0.
const FALLBACKS_NAME = 'afk-stop-fallbacks';
const NOT_A_STOP = 'stdin is not a Stop or StopFailure input with session_id; the stop is let '
  + 'through';

// The stop hook's answer (W3), on Stop and StopFailure alike. Each run sets
// the registered command's fallback count to 0. With no data dir, no run, an
// ended run or a state that cannot be read the stop passes. StopFailure,
// which no hook can continue, writes the report as it stands and changes
// nothing else.
// In a run, in this order: while the person has switched the session to
// plan mode the report is written as it stands and the stop passes (M9);
// past the deadline, compared strictly as the door compares it, the run
// ends as time-limit, unless a background subagent runs, which keeps it
// active (M34); while a background subagent runs the report is written as
// it stands and the stop passes, since the subagent's completion starts a
// new turn (F15); else the finish check decides. Every end goes
// through endRun, which puts the launch limit back and takes the marker
// away, and blocks once with the report's head; the next stop finds the run
// ended and passes. A crash blocks with its cause while the run is active
// and before its deadline, and passes otherwise, so no stop loops past the
// deadline.
export async function getStopAnswer(input: Input): Promise<StopAnswer> {
  const { dataDir, time } = input;

  if (dataDir === undefined || dataDir === '') {
    return PASS;
  }

  const stop = parseStopInput(input.stdinText);
  const read = stop === undefined ? undefined : readStopState(dataDir, stop.sessionId);

  if (stop === undefined || read?.kind !== 'run' || read.state.endedAt !== undefined) {
    resetFallbacks(dataDir);

    return getIdleAnswer(read);
  }

  const runStop: RunStop = { stop, target: { dataDir, sessionId: stop.sessionId }, time };

  // The reset is judged with the stop, so a reset that throws in an active
  // run before its deadline blocks as any crash does.
  try {
    resetFallbacks(dataDir);

    return await judgeStop(runStop, read.state);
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

function resetFallbacks(dataDir: string): void {
  rmSync(getSettingPath(dataDir, FALLBACKS_NAME), { force: true });
}

async function judgeStop(runStop: RunStop, state: RunState): Promise<StopAnswer> {
  const { stop, target, time } = runStop;

  if (stop.event === 'StopFailure' || stop.permissionMode === PLAN_MODE) {
    return passWithReport(target, state);
  }

  if (isPastDeadline(state, time)) {
    return stop.isSubagentRunning
      ? waitForSubagent(target, state)
      : end(target, time, 'time-limit');
  }

  if (stop.isSubagentRunning) {
    return passWithReport(target, state);
  }

  const answer = await getCheckAnswer(state, target, time);

  switch (answer.kind) {
    case 'end':
      return end(target, time, answer.endReason);
    case 'ended':
      return PASS;

    case 'block': {
      const { reason, unreported } = answer;

      return { kind: 'block', reason, detail: describeUnreported(unreported) };
    }
  }
}

function passWithReport(target: Target, state: RunState): StopAnswer {
  const report = writeCurrentReport(target, state.runId);

  return {
    kind: 'pass',
    detail: describeUnreported(report.kind === 'unreported' ? report.cause : undefined),
  };
}

// Past the deadline while a background subagent runs (M34) the run stays
// active, so the door goes on refusing every call but a handback, and the
// subagent's later calls and the turn its completion starts stay guarded.
// The report is written as it stands under the time-limit end, and the stop
// is blocked with its head once for each head, so a subagent that never
// ends leaves the head as the session's last message and the stop after it
// passes. A report that cannot be written gives no head and passes.
function waitForSubagent(target: Target, state: RunState): StopAnswer {
  const report = writeCurrentReport(target, state.runId, 'time-limit');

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
function end(target: Target, time: string, endReason: EndReason): StopAnswer {
  const ended = endRun(target, time, endReason);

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
// the state reads again after the crash; else, or when the state cannot be
// read, the stop passes.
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

  return stop.event === 'Stop' && isActive
    ? { kind: 'block', reason: stopReasons.crashed(cause), detail }
    : { kind: 'pass', detail };
}

function isPastDeadline(state: RunState, time: string): boolean {
  return Date.parse(time) > Date.parse(state.deadline);
}

function describeUnreported(cause: string | undefined): string | undefined {
  return cause === undefined ? undefined : `the report cannot be written: ${ cause }`;
}
