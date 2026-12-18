import assert from 'node:assert/strict';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import {
  appendRunRow,
} from '../../../../../../hooks/claude/autonomia/afk/record/append-run-row.ts';
import {
  writeRunState,
} from '../../../../../../hooks/claude/autonomia/afk/state/write-run-state.ts';
import {
  getStopAnswer,
} from '../../../../../../hooks/claude/autonomia/afk/stop/get-stop-answer.ts';
import {
  countStopFailures,
  readStopFailures,
} from '../../../../../../hooks/claude/autonomia/afk/wake/count-stop-failures.ts';
import {
  type Clock,
  type Input,
  judgeWake,
} from '../../../../../../hooks/claude/autonomia/afk/wake/judge-wake.ts';
import {
  getRunStatePath,
} from '../../../../../../hooks/claude/shared/afk/state/get-run-state-path.ts';
import { writeFinish } from '../finish/write-finish.ts';
import type { AfkRun } from '../../../shared/afk/helpers/make-afk-run.ts';
import { getStopInput, makeStopRun } from '../stop/make-stop-run.ts';

const MINUTE_MS = 60 * 1000;
const FAILED_AT = '2026-12-18T10:00:00.000Z';
const WAKE_TEXT = 'afk wake: the afk run\'s last turn ended on an API error at '
  + '2026-12-18T10:00:00Z. The run goes on: run the finish check of the run text as your next '
  + 'step and go on with the work.';
// A run started a minute before the failure, so its deadline lies 12 hours
// after it.
const STARTED_AT = '2026-12-18T09:59:00.000Z';
const DEADLINE = '2026-12-18T21:59:00.000Z';
// A failure 30 s before the deadline, within the first delay.
const LATE_FAILED_AT = '2026-12-18T21:58:30.000Z';
// A failure a minute before the deadline, whose wake falls on it.
const LAST_FAILED_AT = '2026-12-18T21:58:00.000Z';
const ENDED_AT = '2026-12-18T10:00:30.000Z';
const OTHER_STARTED_AT = '2026-12-18T10:00:20.000Z';
const FAILING = {
  items: [{ id: 'F1', text: 'fails', check: { kind: 'command', command: 'exit 3' } }],
  fences: [],
};
const ASK_ROW = {
  kind: 'ask',
  items: ['F1'],
  question: 'Is the sentence approved?',
  reason: 'r',
} as const;

test('wakes the run with the wake text a minute after its first failed turn', async (t) => {
  const run = makeWakeRun(t);
  const clock = makeClock(FAILED_AT);

  assert.deepEqual(await judgeWake(getInput(run, FAILED_AT), clock), {
    kind: 'wake',
    text: WAKE_TEXT,
  });
  assert.deepEqual(clock.slept, [MINUTE_MS]);
});

test('waits 1, 5, 15, then 60 minutes by the failed turns in a row', async (t) => {
  const run = makeWakeRun(t);
  const clock = makeClock(FAILED_AT);

  await judgeWake(getInput(run, FAILED_AT), clock);
  await judgeWake(getInput(run, FAILED_AT), clock);
  await judgeWake(getInput(run, FAILED_AT), clock);
  await judgeWake(getInput(run, FAILED_AT), clock);
  await judgeWake(getInput(run, FAILED_AT), clock);

  assert.deepEqual(
    clock.slept,
    [MINUTE_MS, 5 * MINUTE_MS, 15 * MINUTE_MS, 60 * MINUTE_MS, 60 * MINUTE_MS],
  );
});

test('lets the session rest with no wait when the delay passes the deadline', async (t) => {
  const run = makeWakeRun(t);
  const clock = makeClock(LATE_FAILED_AT);

  assert.deepEqual(await judgeWake(getInput(run, LATE_FAILED_AT), clock), {
    kind: 'rest',
    detail: undefined,
  });
  assert.deepEqual(clock.slept, []);
});

test('wakes the run when the delay ends on its deadline', async (t) => {
  const run = makeWakeRun(t);
  const wake = await judgeWake(getInput(run, LAST_FAILED_AT), makeClock(LAST_FAILED_AT));

  assert.equal(wake.kind, 'wake');
});

test('lets a waiting run rest and counts no failure', async (t) => {
  const run = makeWakeRun(t);
  const clock = makeClock(FAILED_AT);

  writeFinish(run, FAILING);
  await getStopAnswer(getStopInput(run, FAILED_AT));
  appendRunRow(run.state.runDirectory, ASK_ROW, FAILED_AT);

  assert.deepEqual(await judgeWake(getInput(run, FAILED_AT), clock), {
    kind: 'rest',
    detail: undefined,
  });
  assert.deepEqual([clock.slept, readStopFailures(run)], [[], undefined]);
});

// The Stop that runs the finish check removes the count, which is written
// back as the wake wrote it, so only the wait lets the session rest.
test('lets the run rest when it starts waiting during the delay', async (t) => {
  const run = makeWakeRun(t);
  const clock = makeClock(FAILED_AT, async () => {
    writeFinish(run, FAILING);
    await getStopAnswer(getStopInput(run, FAILED_AT));
    countStopFailures(run, run.state.runId, FAILED_AT);
    appendRunRow(run.state.runDirectory, ASK_ROW, FAILED_AT);
  });

  assert.equal((await judgeWake(getInput(run, FAILED_AT), clock)).kind, 'rest');
});

test('lets an ended run rest', async (t) => {
  const run = makeWakeRun(t, { endedAt: ENDED_AT, endReason: 'off' });
  const clock = makeClock(FAILED_AT);

  assert.equal((await judgeWake(getInput(run, FAILED_AT), clock)).kind, 'rest');
  assert.deepEqual(clock.slept, []);
});

test('lets the run rest when /afk off ends it during the delay', async (t) => {
  const run = makeWakeRun(t);
  const clock = makeClock(FAILED_AT, () => {
    writeRunState(run.dataDir, run.sessionId, {
      ...run.state,
      endedAt: ENDED_AT,
      endReason: 'off',
    });
  });

  assert.equal((await judgeWake(getInput(run, FAILED_AT), clock)).kind, 'rest');
});

test('lets the session rest in plan mode', async (t) => {
  const run = makeWakeRun(t);
  const clock = makeClock(FAILED_AT);
  const input = getInput(run, FAILED_AT, { permission_mode: 'plan' });

  assert.equal((await judgeWake(input, clock)).kind, 'rest');
  assert.deepEqual([clock.slept, readStopFailures(run)], [[], undefined]);
});

test('lets the session rest on a Stop input', async (t) => {
  const run = makeWakeRun(t);
  const input = getInput(run, FAILED_AT, { hook_event_name: 'Stop' });

  assert.equal((await judgeWake(input, makeClock(FAILED_AT))).kind, 'rest');
});

test('lets the session rest with no run', async (t) => {
  const run = makeWakeRun(t);

  rmSync(getRunStatePath(run.dataDir, run.sessionId));

  assert.deepEqual(await judgeWake(getInput(run, FAILED_AT), makeClock(FAILED_AT)), {
    kind: 'rest',
    detail: undefined,
  });
});

test('lets the session rest when another run starts during the delay', async (t) => {
  const run = makeWakeRun(t);
  const clock = makeClock(FAILED_AT, () => {
    writeRunState(run.dataDir, run.sessionId, {
      ...run.state,
      runId: '2026-12-18T10-00-20Z',
      startedAt: OTHER_STARTED_AT,
    });
  });

  assert.equal((await judgeWake(getInput(run, FAILED_AT), clock)).kind, 'rest');
});

// The Stop of a turn the person's line started between the failure and the
// wake removes the count, and a first failure after it may write the same
// count again.
test('lets the session rest when a Stop comes between the failure and the wake', async (t) => {
  const run = makeWakeRun(t);
  const clock = makeClock(FAILED_AT, async () => {
    await getStopAnswer(getStopInput(run, FAILED_AT));
  });

  assert.equal((await judgeWake(getInput(run, FAILED_AT), clock)).kind, 'rest');
});

test('lets the session rest when a Stop and a first failure again come during the delay', async (
  t,
) => {
  const run = makeWakeRun(t);
  const clock = makeClock(FAILED_AT, async () => {
    await getStopAnswer(getStopInput(run, FAILED_AT));
    countStopFailures(run, run.state.runId, ENDED_AT);
  });

  assert.equal((await judgeWake(getInput(run, FAILED_AT), clock)).kind, 'rest');
});

test('lets the session rest with the cause when the count cannot be read after the delay', async (
  t,
) => {
  const run = makeWakeRun(t);
  const path = join(run.dataDir, 'sessions', `${ run.sessionId }_afk-stop-failures.json`);
  const clock = makeClock(FAILED_AT, () => {
    rmSync(path);
    mkdirSync(path);
  });
  const wake = await judgeWake(getInput(run, FAILED_AT), clock);

  assert.equal(wake.kind, 'rest');
  assert.match(
    wake.detail ?? '',
    /^the count of failed turns cannot be read: .*EISDIR.*; the session is not woken$/u,
  );
});

test('lets the session rest when a newer failure comes during the delay', async (t) => {
  const run = makeWakeRun(t);
  const clock = makeClock(FAILED_AT, () => {
    countStopFailures(run, run.state.runId, ENDED_AT);
  });

  assert.equal((await judgeWake(getInput(run, FAILED_AT), clock)).kind, 'rest');
});

test('lets the session rest with the cause when the run state cannot be read', async (t) => {
  const run = makeWakeRun(t);
  const path = getRunStatePath(run.dataDir, run.sessionId);

  // A directory in place of the state makes its read throw EISDIR.
  rmSync(path);
  mkdirSync(path);

  const wake = await judgeWake(getInput(run, FAILED_AT), makeClock(FAILED_AT));

  assert.equal(wake.kind, 'rest');
  assert.match(wake.detail ?? '', /^the run cannot be read: .*EISDIR.*; the session is not woken$/u);
});

test('lets the session rest with the cause when the count cannot be written', async (t) => {
  const run = makeWakeRun(t);

  // A directory in place of the count makes its read throw EISDIR.
  mkdirSync(join(run.dataDir, 'sessions', `${ run.sessionId }_afk-stop-failures.json`));

  assert.deepEqual(await judgeWake(getInput(run, FAILED_AT), makeClock(FAILED_AT)), {
    kind: 'rest',
    detail: 'the count of failed turns cannot be written; the session is not woken',
  });
});

// An active run started at STARTED_AT, with its deadline at DEADLINE, and
// the state's values replaced by the given ones.
function makeWakeRun(t: TestContext, state: Partial<AfkRun['state']> = {}): AfkRun {
  return makeStopRun(t, {
    state: { startedAt: STARTED_AT, deadline: DEADLINE, ...state },
  });
}

// The wake's input for a StopFailure of the run's session at the ISO time,
// with the input's fields replaced by the given ones.
function getInput(run: AfkRun, time: string, fields: object = {}): Input {
  const failure = {
    session_id: run.sessionId,
    hook_event_name: 'StopFailure',
    permission_mode: 'default',
    error: 'server_error',
    ...fields,
  };

  return { stdinText: JSON.stringify(failure), dataDir: run.dataDir, time };
}

// A clock that starts at the ISO time and moves on by each sleep, which it
// records and during which it runs the step given.
function makeClock(
  start: string,
  during: () => void | Promise<void> = () => undefined,
): Clock & { readonly slept: number[] } {
  const slept: number[] = [];

  return {
    slept,
    now: () => new Date(
      Date.parse(start) + slept.reduce((sum, milliseconds) => sum + milliseconds, 0),
    ).toISOString(),
    sleep: async (milliseconds) => {
      slept.push(milliseconds);
      await during();
    },
  };
}
