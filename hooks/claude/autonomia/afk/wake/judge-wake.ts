import { getFirstLine } from '../../../../shared/get-first-line.ts';
import type { Target } from '../../../../shared/settings/get-target.ts';
import { readRunState, type RunState } from '../../../shared/afk/state/read-run-state.ts';
import { getWaiting } from '../stop/get-waiting.ts';
import { isPastDeadline } from '../stop/is-past-deadline.ts';
import { parseStopInput } from '../stop/parse-stop-input.ts';
import {
  countStopFailures,
  readStopFailures,
  type StopFailures,
} from './count-stop-failures.ts';
import { formatWakeText } from './format-wake-text.ts';

export interface Input {
  readonly stdinText: string;
  // The state directory, where the session's run state and its count of
  // failed turns live.
  readonly dataDir: string | undefined;
  // The ISO time of the failure.
  readonly time: string;
}

export interface Clock {
  // The ISO time now, read after the delay.
  readonly now: () => string;
  readonly sleep: (milliseconds: number) => Promise<void>;
}

// Wake the session with the text, or let it rest, with what failed when the
// wake could not be judged.
export type Wake =
  | { readonly kind: 'wake'; readonly text: string }
  | { readonly kind: 'rest'; readonly detail: string | undefined };

const MINUTE_MS = 60 * 1000;
// The delay before a wake, in minutes, at the first, the second and the
// third failed turn in a row.
const FIRST_DELAY_MINUTES: readonly number[] = [1, 5, 15];
// The delay at the fourth failed turn in a row and every later one.
const LATER_DELAY_MINUTES = 60;
const PLAN_MODE = 'plan';
const REST: Wake = { kind: 'rest', detail: undefined };

// Whether the turn a StopFailure ended is started again, and when. The wake
// counts the failure (countStopFailures) and waits its delay only when the
// session's run is active, not past its deadline, not in plan mode and not
// waiting for the person (getWaiting), and when the failure's time plus the
// delay is not past the deadline. After the delay it reads the run and the
// count again, and wakes only when the run is the same, still active, before
// its deadline and not waiting, and the count still holds this failure's
// write: run id, count and time alike. Writes the count; a read
// that throws, or a count that cannot be kept, lets the session rest with
// the cause.
export async function judgeWake(input: Input, clock: Clock): Promise<Wake> {
  const { dataDir, time } = input;
  const failure = parseStopInput(input.stdinText);

  if (dataDir === undefined || dataDir === '' || failure?.event !== 'StopFailure'
    || failure.permissionMode === PLAN_MODE) {
    return REST;
  }

  const target = { dataDir, sessionId: failure.sessionId };
  const read = readActive(target, time);

  if (read.kind !== 'active') {
    return read.wake;
  }

  const { runId } = read.state;
  const failures = countStopFailures(target, runId, time);

  if (failures === undefined) {
    return {
      kind: 'rest',
      detail: 'the count of failed turns cannot be written; the session is not woken',
    };
  }

  const delay = getDelayMinutes(failures) * MINUTE_MS;

  if (isPastDeadline(read.state, new Date(Date.parse(time) + delay).toISOString())) {
    return REST;
  }

  await clock.sleep(delay);

  return judgeAfterDelay(target, { runId, failures, failedAt: time }, clock.now());
}

type ActiveRead =
  | { readonly kind: 'active'; readonly state: RunState }
  | { readonly kind: 'inactive'; readonly wake: Wake };

// The session's run when it is active at the time, before its deadline and
// not waiting; else the rest, with the cause when a read throws.
function readActive({ dataDir, sessionId }: Target, time: string): ActiveRead {
  try {
    const read = readRunState(dataDir, sessionId);

    return read.kind === 'run' && read.state.endedAt === undefined
      && !isPastDeadline(read.state, time) && !getWaiting(read.state)
      ? { kind: 'active', state: read.state }
      : { kind: 'inactive', wake: REST };
  } catch (error) {
    return {
      kind: 'inactive',
      wake: {
        kind: 'rest',
        detail: `the run cannot be read: ${ getFirstLine(error) }; the session is not woken`,
      },
    };
  }
}

// The wake after the delay, at the ISO time now: only when the session's run
// is the same, still active, before its deadline and not waiting, and the
// count still holds this failure's whole write, so a Stop that removed it, a
// newer failure that added to it and a first failure written again after a
// Stop each leave the session to the later turn.
function judgeAfterDelay(target: Target, write: StopFailures, now: string): Wake {
  const again = readActive(target, now);

  if (again.kind !== 'active') {
    return again.wake;
  }

  let count: StopFailures | undefined;

  try {
    count = readStopFailures(target);
  } catch (error) {
    return {
      kind: 'rest',
      detail: `the count of failed turns cannot be read: ${ getFirstLine(error) }; the session `
        + 'is not woken',
    };
  }

  const isOwnWrite = again.state.runId === write.runId && count?.runId === write.runId
    && count.failures === write.failures && count.failedAt === write.failedAt;

  return isOwnWrite ? { kind: 'wake', text: formatWakeText(write.failedAt) } : REST;
}

function getDelayMinutes(failures: number): number {
  return FIRST_DELAY_MINUTES[failures - 1] ?? LATER_DELAY_MINUTES;
}
