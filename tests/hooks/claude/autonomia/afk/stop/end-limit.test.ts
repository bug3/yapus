import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import type {
  ClaudeRun,
  ClaudeRunner,
} from '../../../../../../hooks/claude/autonomia/afk/limit/read-weekly-limit.ts';
import {
  readRunRows,
} from '../../../../../../hooks/claude/shared/afk/record/read-run-rows.ts';
import type { RunState } from '../../../../../../hooks/claude/shared/afk/state/read-run-state.ts';
import {
  readRunState,
} from '../../../../../../hooks/claude/shared/afk/state/read-run-state.ts';
import {
  getStopAnswer,
  type StopAnswer,
} from '../../../../../../hooks/claude/autonomia/afk/stop/get-stop-answer.ts';
import { writeFinish } from '../finish/write-finish.ts';
import type { AfkRun } from '../../../shared/afk/helpers/make-afk-run.ts';
import { getPastDeadline, getStopInput, makeStopRun } from './make-stop-run.ts';

// What claude -p /usage printed, its week lines indented as on screen.
const USAGE = 'Session usage\n'
  + '  Current session: 4% used\n'
  + '  Current week (all models): 31% used, resets Dec 24\n'
  + '  Current week (Opus): 12% used, resets Dec 24\n';
const LINES = [
  'Current week (all models): 31% used, resets Dec 24',
  'Current week (Opus): 12% used, resets Dec 24',
];
const RAN: ClaudeRun = { error: undefined, status: 0, signal: undefined, stdout: USAGE };
const PASSING = {
  items: [{ id: 'F1', text: 'passes', check: { kind: 'command', command: 'true' } }],
  fences: [],
};
const FAILING = {
  items: [{ id: 'F1', text: 'fails', check: { kind: 'command', command: 'exit 3' } }],
  fences: [],
};
const TIME_LIMIT_NOTICE = 'The /afk run has ended (time limit); this session is no longer in afk '
  + 'mode.';
// Each failure of the reading, with the cause the end row keeps.
const FAILURES: readonly {
  readonly name: string;
  readonly runner: ClaudeRunner;
  readonly cause: string;
}[] = [
  {
    name: 'a runner that throws',
    runner: () => {
      throw new Error('no runner\nsecond line');
    },
    cause: 'claude -p /usage could not start: no runner',
  },
  {
    name: 'a spawn error',
    runner: () => ({
      ...RAN,
      error: Object.assign(new Error('spawnSync claude ENOENT'), { code: 'ENOENT' }),
      status: undefined,
      stdout: '',
    }),
    cause: 'claude -p /usage could not start: spawnSync claude ENOENT',
  },
  {
    name: 'the time limit',
    runner: () => ({
      ...RAN,
      error: Object.assign(new Error('spawnSync claude ETIMEDOUT'), { code: 'ETIMEDOUT' }),
      status: undefined,
      signal: 'SIGTERM',
    }),
    cause: 'claude -p /usage did not end within 60 seconds',
  },
  {
    name: 'a non-zero exit',
    runner: () => ({ ...RAN, status: 1, stdout: '' }),
    cause: 'claude -p /usage exited 1',
  },
  {
    name: 'no week line',
    runner: () => ({ ...RAN, stdout: 'Session usage\n' }),
    cause: 'no line opens with "Current week ("',
  },
];

test('writes the end limit row before the run ends at its time limit, so the head shows it',
  async (t) => {
    const run = makeStopRun(t);
    const time = getPastDeadline(run);
    const calls: unknown[] = [];
    const answer = await getStopAnswer({
      ...getStopInput(run, time),
      readLimit: (args, timeoutMs) => {
        calls.push([args, timeoutMs]);

        return RAN;
      },
    });

    assert.deepEqual(calls, [[['-p', '/usage', '--no-session-persistence'], 60000]]);
    assert.deepEqual(readLimitRows(run), [{ phase: 'end', lines: LINES, time }]);
    assert.ok(answer.kind === 'block');
    assert.match(answer.reason, new RegExp(`; at the end, ${ time.replace(/\.\d+Z$/u, 'Z') }, `
      + 'Current week \\(all models\\): 31% used, resets Dec 24, Current week \\(Opus\\): 12% '
      + 'used, resets Dec 24; other sessions spend it too\\.', 'u'));
    assertEnded(run, answer, { time, endReason: 'time-limit' });
  });

test('writes the end limit row when the run finishes', async (t) => {
  const run = makeStopRun(t);
  const time = run.state.startedAt;

  writeFinish(run, PASSING);
  const answer = await getStopAnswer({ ...getStopInput(run, time), readLimit: () => RAN });

  assert.deepEqual(readLimitRows(run), [{ phase: 'end', lines: LINES, time }]);
  assert.ok(answer.kind === 'block');
  assert.match(answer.reason, /\n\nafk run [^:]+: finished, /u);
  assert.deepEqual(
    readRunState(run.dataDir, run.sessionId),
    { kind: 'run', state: { ...run.state, endedAt: time, endReason: 'finished' } },
  );
});

for (const { name, runner, cause } of FAILURES) {
  test(`writes the cause and ends the run on ${ name }`, async (t) => {
    const run = makeStopRun(t);
    const time = getPastDeadline(run);
    const answer = await getStopAnswer({ ...getStopInput(run, time), readLimit: runner });

    assert.deepEqual(readLimitRows(run), [{ phase: 'end', cause, time }]);
    assertEnded(run, answer, { time, endReason: 'time-limit' });
  });
}

test('ends the run when the end limit row cannot be written', async (t) => {
  const run = makeStopRun(t);
  const time = getPastDeadline(run);

  mkdirSync(join(run.state.runDirectory, 'record.jsonl'));
  const answer = await getStopAnswer({ ...getStopInput(run, time), readLimit: () => RAN });

  assertEnded(run, answer, { time, endReason: 'time-limit' });
});

test('reads nothing and writes no limit row without a runner', async (t) => {
  const run = makeStopRun(t);
  const time = getPastDeadline(run);
  const answer = await getStopAnswer(getStopInput(run, time));

  assert.deepEqual(readLimitRows(run), []);
  assertEnded(run, answer, { time, endReason: 'time-limit' });
});

test('runs nothing and writes no limit row with nested sessions off', async (t) => {
  await assertNotRead(t, { nestedSessions: false });
});

test('runs nothing and writes no limit row on a login not on the subscription', async (t) => {
  await assertNotRead(t, { billing: { authMethod: 'api-key', apiProvider: 'firstParty' } });
});

test('runs nothing at a stop that does not end the run', async (t) => {
  const run = makeStopRun(t);
  const calls: unknown[] = [];

  writeFinish(run, FAILING);
  const answer = await getStopAnswer({
    ...getStopInput(run, run.state.startedAt),
    readLimit: (args) => {
      calls.push(args);

      return RAN;
    },
  });

  assert.equal(answer.kind, 'block');
  assert.deepEqual([calls, readLimitRows(run)], [[], []]);
  assert.deepEqual(readRunState(run.dataDir, run.sessionId), { kind: 'run', state: run.state });
});

// Ends a run of the state at its time limit with a runner that must not
// run, and asserts that it ran not, that no limit row is written and that
// the run ended.
async function assertNotRead(t: TestContext, state: Partial<RunState>): Promise<void> {
  const run = makeStopRun(t, { state });
  const time = getPastDeadline(run);
  const calls: unknown[] = [];
  const answer = await getStopAnswer({
    ...getStopInput(run, time),
    readLimit: (args) => {
      calls.push(args);

      return RAN;
    },
  });

  assert.deepEqual([calls, readLimitRows(run)], [[], []]);
  assertEnded(run, answer, { time, endReason: 'time-limit' });
}

// Asserts that the stop ended the run for the reason at the time and blocked
// with the notice on screen that the run has ended.
function assertEnded(
  run: AfkRun,
  answer: StopAnswer,
  ended: { readonly time: string; readonly endReason: 'time-limit' },
): void {
  assert.ok(answer.kind === 'block');
  assert.equal(answer.notice, TIME_LIMIT_NOTICE);
  assert.deepEqual(
    readRunState(run.dataDir, run.sessionId),
    { kind: 'run', state: { ...run.state, endedAt: ended.time, endReason: ended.endReason } },
  );
}

// The limit rows of the run's record.jsonl, each without its kind and number.
function readLimitRows(run: AfkRun): unknown[] {
  return readRunRows(run.state.runDirectory)
    .filter(({ kind }) => kind === 'limit')
    .map(({ fields }) => Object.fromEntries(Object.entries(fields)
      .filter(([key]) => key !== 'n' && key !== 'kind')));
}
