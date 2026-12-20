import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { getFirstLine } from '../../../../shared/get-first-line.ts';
import type { Leaf } from '../../../../shared/settings/resolve-setting.ts';
import type { ClaudeRunner } from '../limit/read-weekly-limit.ts';
import { readRunState, type ReadRunState } from '../../../shared/afk/state/read-run-state.ts';
import { resetStopFailures } from '../wake/count-stop-failures.ts';
import { countCrashedStops, resetCrashedStops } from './count-crashed-stops.ts';
import { isPastDeadline } from './is-past-deadline.ts';
import type { RunStop, StopAnswer } from './active/judge-stop.ts';
import { parseStopInput } from './parse-stop-input.ts';
import { stopReasons } from './stop-reasons.ts';

export type { StopAnswer } from './active/judge-stop.ts';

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
  // The runner the weekly limit is read with when the stop ends the run;
  // without it no reading is made, so that no test starts claude.
  readonly readLimit?: ClaudeRunner;
}

type StopState = ReadRunState | { readonly kind: 'unreadable'; readonly cause: string };

const PASS: StopAnswer = { kind: 'pass', detail: undefined };

// The count of blocks the registered command's fallback printed in a row
// when run.sh failed: <pluginDataDir>/afk-stop-fallbacks. Its absence is 0.
export const FALLBACKS: Leaf = { plugin: 'autonomia', name: 'afk-stop-fallbacks' };

// The crashes in a row that block, as many as the fallback's blocks.
const CRASH_BLOCKS = 3;
const NOT_A_STOP = 'stdin is not a Stop or StopFailure input with session_id; the stop is let '
  + 'through';

// The stop hook's answer, on Stop and StopFailure alike. Each run sets
// the registered command's fallback count to 0. With no data dir, no run, an
// ended run or a state that cannot be read the stop passes. StopFailure,
// which no Stop answer can continue, writes the report as it stands and
// changes nothing else; the wake hook (afk/wake) starts the next turn after
// its delay.
// In a run, in this order: while the person has switched the session to
// plan mode the report is written as it stands and the stop passes;
// past the deadline, compared strictly as the door compares it, the run
// ends as time-limit, unless a background subagent runs, which keeps it
// active; when the nudge (getNudge) has a block due, the run's direction
// facts about every 30 minutes, else a ready block naming the plan's ready
// rows no earlier block named, the finish check below runs at once, whatever
// background task runs, as the shell task's check below while only a shell
// task runs, and a check that is done ends the run with no block
// of the nudge, unless a background subagent or workflow runs, which the run
// never ends under: the stop then passes with the report and the run ends at
// a later stop; a run another hook ended meanwhile stays ended; a check that
// finds the run waiting for the person lets the stop pass as a wait, with no
// block of the nudge; any other check gives the nudge's block after the
// check's own reason, and when that
// gives nothing the check's answer stands, the stop passing with the report
// while a background task runs; the nudge gives way to the rest of this
// order when it has nothing due or a read fails;
// while a background subagent or workflow runs the report is
// written as it stands and the stop passes, since the task's completion
// starts a new turn; while the run waits for the person on a last finish
// check that still stands (getWaiting) the report is written as it stands
// and the stop passes with no check, so the run stays open until the
// person's next line or its deadline; while only a background shell task
// runs the finish check runs, with no wait for another check of the run, and
// ends the run when it is done, since a shell task that never ends starts no
// turn, and otherwise the stop passes as with a subagent, as a wait when the
// check finds the run waiting (isWaitingOn), or is blocked with the nudge's
// block when one is due and the check finds the run neither done nor
// waiting; else the finish check decides,
// and a check whose every item passes, is held or is asked, one asked, lets
// the stop pass as a wait too. A stop that passes as a wait starts the count
// of unchanged stops again (resetUnchangedStops).
// A workflow or shell task counts before the deadline only: one
// that outlives the deadline lets the run end as time-limit at the first
// stop after it, and a workflow that never ends starts no turn, so the run
// stays active, its report written, until the stop of a later turn past the
// deadline, such as the person's next message, ends it as time-limit, or
// the person types /afk off. Every end first writes the weekly limit's end
// row when the input carries a runner to read it with (readLimit), then goes
// through endRun, which puts the launch limit back and takes the marker away,
// and blocks once with the report's head and the notice on screen that the run
// has ended; the next stop finds the run ended and passes. A crash blocks
// with its cause while the run is active
// and before its deadline, at most CRASH_BLOCKS stops in a row, and passes
// otherwise, so no crash loops past the deadline or for hours before it; a
// stop answered with no crash sets the count of crashes to 0 when it can.
// Every Stop of the session, a StopFailure never, removes the count of
// turns in a row an API error ended (resetStopFailures).
export async function getStopAnswer(input: Input): Promise<StopAnswer> {
  const { pluginDataDir, dataDir, env, time, readLimit } = input;

  if (pluginDataDir === undefined || dataDir === undefined || dataDir === '') {
    return PASS;
  }

  const stop = parseStopInput(input.stdinText);

  // Before any answer, so a Stop that crashes or finds no run removes it too.
  if (stop?.event === 'Stop') {
    resetStopFailures({ dataDir, sessionId: stop.sessionId });
  }

  const read = stop === undefined ? undefined : readStopState(dataDir, stop.sessionId);

  if (stop === undefined || read?.kind !== 'run' || read.state.endedAt !== undefined) {
    resetFallbacks(pluginDataDir);

    if (stop !== undefined) {
      resetCrashedStops({ dataDir, sessionId: stop.sessionId });
    }

    return getIdleAnswer(read);
  }

  const target = { dataDir, sessionId: stop.sessionId };
  const runStop: RunStop = { stop, target, pluginDataDir, env, time, readLimit };

  // The fallback reset is judged with the stop, so a reset that throws in an
  // active run before its deadline blocks as any crash does.
  try {
    resetFallbacks(pluginDataDir);

    // Loaded only here, so a stop with no active run never loads the finish,
    // report and end-run machinery; a load that fails is a crash.
    const { judgeStop } = await import('./active/judge-stop.ts');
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
  rmSync(join(pluginDataDir, FALLBACKS.name), { force: true });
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
    : { kind: 'block', reason: stopReasons.crashed(cause), detail, notice: undefined };
}
