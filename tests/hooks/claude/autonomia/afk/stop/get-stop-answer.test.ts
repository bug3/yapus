import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { isDeepStrictEqual } from 'node:util';
import {
  appendRunRow,
  type NewRow,
} from '../../../../../../hooks/claude/autonomia/afk/record/append-run-row.ts';
import { hashText } from '../../../../../../hooks/shared/files/hash-text.ts';
import { readRunRows } from '../../../../../../hooks/claude/shared/afk/record/read-run-rows.ts';
import {
  readFinishResults,
} from '../../../../../../hooks/claude/autonomia/afk/report/read-finish-files.ts';
import {
  getActiveMarkerPath,
  getRunStatePath,
} from '../../../../../../hooks/claude/shared/afk/state/get-run-state-path.ts';
import {
  readRunState,
} from '../../../../../../hooks/claude/shared/afk/state/read-run-state.ts';
import {
  writeRunState,
} from '../../../../../../hooks/claude/autonomia/afk/state/write-run-state.ts';
import {
  getStopAnswer,
} from '../../../../../../hooks/claude/autonomia/afk/stop/get-stop-answer.ts';
import type {
  StopAnswer,
} from '../../../../../../hooks/claude/autonomia/afk/stop/active/judge-stop.ts';
import {
  countStopFailures,
  readStopFailures,
} from '../../../../../../hooks/claude/autonomia/afk/wake/count-stop-failures.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';
import { writeFinish } from '../finish/write-finish.ts';
import type { AfkRun } from '../../../shared/afk/helpers/make-afk-run.ts';
import { getPastDeadline, getStopInput, makeStopRun } from './make-stop-run.ts';
import { getRunName } from '../../../../../../hooks/shared/afk/get-run-directory.ts';
import {
  LAUNCHES,
} from '../../../../../../hooks/claude/shared/gates/launch/admit-launch.ts';
import {
  getAgentsPath,
  recordAgentRow,
} from '../../../../../../hooks/claude/orchestra/record-agent-row.ts';
import { getSettingPath } from '../../../../../../hooks/shared/settings/resolve-setting.ts';

const ENDED_AT = '2026-11-30T23:00:00.000Z';
const PLAN = { permission_mode: 'plan' };
const SUBAGENT = {
  background_tasks: [
    { id: 'a1', type: 'subagent', status: 'running', description: 'work' },
  ],
};
const FINISHED_SUBAGENT = {
  background_tasks: [
    { id: 'a1', type: 'subagent', status: 'completed', description: 'work' },
  ],
};
// The running workflow a Stop input held in a measured session.
const WORKFLOW = {
  background_tasks: [
    {
      id: 'wxjd0ubmq',
      type: 'workflow',
      status: 'running',
      description: 'Probe a running workflow',
      name: 'stop-probe',
    },
  ],
};
const FINISHED_WORKFLOW = {
  background_tasks: [{ ...WORKFLOW.background_tasks[0], status: 'completed' }],
};
const SKIP_ROW = { kind: 'skip', guard: 'others', command: 'git push', reason: 'r' } as const;
const SHELL = {
  background_tasks: [
    { id: 'b1', type: 'shell', status: 'running', description: 'sleep', command: 'sleep 100' },
  ],
};
const SUBAGENT_AND_SHELL = {
  background_tasks: [...SUBAGENT.background_tasks, ...SHELL.background_tasks],
};
const PASSING = {
  items: [{ id: 'F1', text: 'passes', check: { kind: 'command', command: 'true' } }],
  fences: [],
};
const FAILING = {
  items: [{ id: 'F1', text: 'fails', check: { kind: 'command', command: 'exit 3' } }],
  fences: [],
};
const PASS = { kind: 'pass', detail: undefined };
const LOCK = 'finish-results.json.lock';
// A stop that waits for another check fails instead of waiting for good.
const BOUNDED = { timeout: 10000 };
const PUSHING = {
  items: [{ id: 'F1', text: 'pushes', check: { kind: 'command', command: 'git push' } }],
  fences: [],
};
const HOLD_ROWS = [
  { kind: 'skip', guard: 'others', command: 'git push', reason: 'r' },
  { kind: 'hold', item: 'F1', row: 1 },
];
const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const DIRECTION_CHECK: NewRow = { kind: 'check', scope: 'direction', done: [], ready: [] };
const READY_PLAN = '2026-12/topic';
const READY_REASON = 'the afk run goes on: these slices of the plan are ready and nobody builds '
  + 'them: S02. Start each now, in the background and in one message, or record with `record '
  + 'decide` why one waits; the Stop hook names each row once.';
const TIME_LIMIT_NOTICE = 'The /afk run has ended (time limit); this session is no longer in afk '
  + 'mode.';
const ASK_ROW: NewRow = {
  kind: 'ask',
  items: ['F1'],
  question: 'Is the sentence approved?',
  reason: 'r',
};
const HOLD_ROW: NewRow = { kind: 'hold', item: 'F1', row: 1 };
const VERDICT_ROW: NewRow = {
  kind: 'verdict',
  item: 'F1',
  verdict: 'APPROVE',
  hash: 'h',
  agentId: 'a1',
};

test('blocks a stop with the plan rows ready while a background subagent runs', async (t) => {
  const run = makeReadyRun(t);
  const answer = await getStopAnswer(getStopInput(run, run.state.startedAt, SUBAGENT));
  const again = await getStopAnswer(getStopInput(run, run.state.startedAt, SUBAGENT));

  assert.deepEqual(answer, {
    kind: 'block', reason: READY_REASON, detail: undefined, notice: undefined,
  });
  assert.deepEqual(again, { kind: 'pass', detail: undefined });
});

test('ends the run with no ready block when every item passes and a row is ready', async (t) => {
  const run = makeReadyRun(t);
  const time = run.state.startedAt;

  writeFinish(run, PASSING);
  const answer = await getStopAnswer(getStopInput(run, time));

  assert.ok(answer.kind === 'block');
  assert.match(answer.reason, new RegExp(`\n\nafk run ${ run.state.runId }: finished, `, 'u'));
  assert.deepEqual(
    [readRunState(run.dataDir, run.sessionId), hasReadyRow(run)],
    [{ kind: 'run', state: { ...run.state, endedAt: time, endReason: 'finished' } }, false],
  );
});

test('gives the ready block once after one finish check when an item fails', async (t) => {
  const run = makeReadyRun(t);
  const marker = join(makeTempDir(t), 'marker.txt');

  writeFinish(run, getMarking(marker, ['F1']));
  const answer = await getStopAnswer(getStopInput(run, run.state.startedAt));
  const checks = countMarks(marker);
  const again = await getStopAnswer(getStopInput(run, run.state.startedAt));

  assert.ok(answer.kind === 'block' && again.kind === 'block');
  assert.match(answer.reason, /^the afk run goes on: an item of the finish list fails /u);
  assert.match(answer.reason, /\nF1 .*fail/u);
  assert.deepEqual([answer.reason.split('\n').at(-1), checks], [READY_REASON, 1]);
  assert.match(again.reason, /^the afk run goes on: an item of the finish list fails /u);
  assert.deepEqual([countMarks(marker), hasReadyRow(run)], [2, true]);
});

test('gives the ready block and checks for completion only after the workflow ends', async (t) => {
  const run = makeReadyRun(t);
  const time = run.state.startedAt;
  const marker = join(makeTempDir(t), 'marker.txt');

  writeFinish(run, getMarking(marker, ['F1'], 0));
  const answer = await getStopAnswer(getStopInput(run, time, WORKFLOW));

  assert.ok(answer.kind === 'block');
  assert.equal(answer.reason, READY_REASON);
  assert.equal(existsSync(marker), false);
  const after = await getStopAnswer(getStopInput(run, time, FINISHED_WORKFLOW));

  assert.ok(after.kind === 'block');
  assert.match(after.reason, new RegExp(`\n\nafk run ${ run.state.runId }: finished, `, 'u'));
  assert.deepEqual(
    [readRunState(run.dataDir, run.sessionId), hasReadyRow(run), countMarks(marker)],
    [{ kind: 'run', state: { ...run.state, endedAt: time, endReason: 'finished' } }, true, 1],
  );
});

test('names no ready row past the deadline', async (t) => {
  const run = makeReadyRun(t);
  const answer = await getStopAnswer(getStopInput(run, getPastDeadline(run), SUBAGENT));

  assert.ok(answer.kind === 'block');
  assert.match(answer.reason, /^the afk run's time limit has passed /u);
});

test('runs the finish check when a source of the nudge throws', async (t) => {
  const run = makeReadyRun(t);

  // A directory in place of the launch log makes the budget's read throw.
  mkdirSync(`${ getSettingPath(run.dataDir, LAUNCHES, run.sessionId) }.log`, { recursive: true });
  const answer = await getStopAnswer(getStopInput(run, run.state.startedAt));

  assert.ok(answer.kind === 'block');
  assert.match(answer.reason, /^the afk run goes on, and the finish check refuses finish\.json: /u);
});

test('blocks a stop with the direction facts 30 minutes after the start', async (t) => {
  const run = makeStopRun(t);
  const time = new Date(Date.parse(run.state.startedAt) + 30 * MINUTE_MS).toISOString();
  const answer = await getStopAnswer(getStopInput(run, time, SUBAGENT));
  const again = await getStopAnswer(getStopInput(run, time, SUBAGENT));

  assert.ok(answer.kind === 'block');
  assert.match(answer.reason, /^the afk run's direction check at .+Z, every 30 minutes: /u);
  assert.match(answer.notice ?? '', /^afk direction check at .+Z: no finish check has run\.$/u);
  assert.deepEqual(again, { kind: 'pass', detail: undefined });
});

test('asks for a direction review in the facts an hour after the start', async (t) => {
  const run = makeStopRun(t);
  const time = new Date(Date.parse(run.state.startedAt) + 60 * MINUTE_MS).toISOString();
  const path = join(run.state.runDirectory, 'judge', 'D1.diff');

  writeFinish(run, { ...FAILING, goals: [{ id: 'G1', text: 'the help names the option' }] });
  const answer = await getStopAnswer(getStopInput(run, time, SUBAGENT));

  assert.ok(answer.kind === 'block');
  assert.ok(answer.reason.includes('- Direction review D1, asked for hour: launch '
    + 'orchestra:diff-reviewer now, in the background, with the description "[standard] judge '
    + `D1", the diff file ${ path } and the acceptance criterion: `));
  assert.ok(existsSync(path));
});

test('runs the finish check when the facts are due and the agent record is unread', async (t) => {
  const run = makeStopRun(t);
  const time = new Date(Date.parse(run.state.startedAt) + 30 * MINUTE_MS).toISOString();

  // A directory in place of the agent record makes the launches unread.
  mkdirSync(getAgentsPath(run.dataDir), { recursive: true });
  const answer = await getStopAnswer(getStopInput(run, time));

  assert.ok(answer.kind === 'block');
  assert.match(answer.reason, /^the afk run goes on, and the finish check refuses finish\.json: /u);
  assert.equal(answer.notice, undefined);
});

test('ends the run with no direction facts when they are due and every item passes', async (t) => {
  const run = makeStopRun(t);
  const time = getLater(run, 30);
  const marker = join(makeTempDir(t), 'marker.txt');

  writeFinish(run, getMarking(marker, ['F1'], 0));
  const answer = await getStopAnswer(getStopInput(run, time));

  assert.ok(answer.kind === 'block');
  assert.match(answer.reason, new RegExp(`\n\nafk run ${ run.state.runId }: finished, `, 'u'));
  assert.deepEqual(
    [readRunState(run.dataDir, run.sessionId), hasCheckRow(run), countMarks(marker)],
    [{ kind: 'run', state: { ...run.state, endedAt: time, endReason: 'finished' } }, false, 1],
  );
});

test('gives the direction facts while a subagent runs even with a passing list', async (t) => {
  const run = makeStopRun(t);

  writeFinish(run, PASSING);
  const answer = await getStopAnswer(getStopInput(run, getLater(run, 30), SUBAGENT));

  assert.ok(answer.kind === 'block');
  assert.match(answer.reason, /^the afk run's direction check at /u);
  assert.deepEqual(
    [readRunState(run.dataDir, run.sessionId), hasCheckRow(run)],
    [{ kind: 'run', state: run.state }, true],
  );
});

test('starts no finish command when direction facts are due and a subagent runs', async (t) => {
  const run = makeStopRun(t);
  const marker = join(makeTempDir(t), 'marker.txt');

  writeFinish(run, getMarking(marker, ['F1']));
  await getStopAnswer(getStopInput(run, getLater(run, 30), SUBAGENT));

  assert.equal(existsSync(marker), false);
});

test('gives the direction facts after one finish check when an item fails', async (t) => {
  const run = makeStopRun(t);
  const marker = join(makeTempDir(t), 'marker.txt');

  writeFinish(run, getMarking(marker, ['F1']));
  const answer = await getStopAnswer(getStopInput(run, getLater(run, 30)));

  assert.ok(answer.kind === 'block');
  assert.match(answer.reason, /^the afk run's direction check at .+Z, every 30 minutes: /mu);
  assert.match(answer.notice ?? '', /^afk direction check at .+Z: 1 fail of 1 finish items\.$/u);
  assert.deepEqual([countMarks(marker), hasCheckRow(run)], [1, true]);
});

test('passes a waiting run\'s stop with no ready block and no direction facts', async (t) => {
  const ready = makeReadyRun(t);
  const due = makeStopRun(t);
  const time = getLater(due, 30);

  for (const run of [ready, due]) {
    writeFinish(run, FAILING);
    appendRunRow(run.state.runDirectory, ASK_ROW, run.state.startedAt);
  }

  const answers = [
    await getStopAnswer(getStopInput(ready, ready.state.startedAt)),
    await getStopAnswer(getStopInput(due, time)),
  ];

  assert.deepEqual(answers.map(getWaitPass), [PASS, PASS]);
  assert.deepEqual([hasReadyRow(ready), hasCheckRow(due)], [false, false]);
});

test('blocks a shell-only stop at once with a ready row and another check', BOUNDED, async (t) => {
  const run = makeReadyRun(t);

  writeFinish(run, PASSING);
  writeFileSync(join(run.state.runDirectory, LOCK), String(process.pid));
  const answer = await getStopAnswer(getStopInput(run, run.state.startedAt, SHELL));

  assert.ok(answer.kind === 'block');
  assert.equal(answer.reason, READY_REASON);
  assert.deepEqual(readRunState(run.dataDir, run.sessionId), { kind: 'run', state: run.state });
});

test('ends a shell-only stop\'s run with no ready block when every item passes', async (t) => {
  const run = makeReadyRun(t);
  const time = run.state.startedAt;

  writeFinish(run, PASSING);
  const answer = await getStopAnswer(getStopInput(run, time, SHELL));

  assert.ok(answer.kind === 'block');
  assert.match(answer.reason, new RegExp(`\n\nafk run ${ run.state.runId }: finished, `, 'u'));
  assert.equal(hasReadyRow(run), false);
});

test('passes a stop of a session with no run', async (t) => {
  const dataDir = makeTempDir(t);
  const stop = { session_id: 's1', hook_event_name: 'Stop' };
  const answer = await getStopAnswer({
    stdinText: JSON.stringify(stop),
    pluginDataDir: dataDir,
    dataDir,
    env: process.env,
    time: ENDED_AT,
  });

  assert.deepEqual(answer, { kind: 'pass', detail: undefined });
});

test('passes a stop of an ended run in plan mode past its deadline', async (t) => {
  const run = makeStopRun(t);
  const ended = { ...run.state, endedAt: ENDED_AT, endReason: 'off' } as const;

  writeRunState(run.dataDir, run.sessionId, ended);
  const answer = await getStopAnswer(getStopInput(run, getPastDeadline(run), PLAN));

  assert.deepEqual(answer, { kind: 'pass', detail: undefined });
  assert.equal(existsSync(join(run.state.runDirectory, 'return.md')), false);
});

test('writes the report and passes a stop in plan mode past the deadline', async (t) => {
  const run = makeStopRun(t);
  const answer = await getStopAnswer(getStopInput(run, getPastDeadline(run), PLAN));

  assert.deepEqual(answer, { kind: 'pass', detail: undefined });
  assert.equal(existsSync(join(run.state.runDirectory, 'return.md')), true);
  assert.deepEqual(readRunState(run.dataDir, run.sessionId), { kind: 'run', state: run.state });
});

test('ends the run as time-limit past the deadline and blocks with the head', async (t) => {
  const run = makeStopRun(t);
  const time = getPastDeadline(run);
  const answer = await getStopAnswer(getStopInput(run, time));

  assert.ok(answer.kind === 'block');
  assert.match(answer.reason, new RegExp('^the afk run has ended and its report is written\\. '
    + `End your turn now with this head as your last message:\n\nafk run ${
      run.state.runId }: time limit, `, 'u'));
  assert.equal(answer.notice, TIME_LIMIT_NOTICE);
  assert.deepEqual(
    [readRunState(run.dataDir, run.sessionId), existsSync(getActiveMarkerPath(run.pluginDataDir))],
    [{ kind: 'run', state: { ...run.state, endedAt: time, endReason: 'time-limit' } }, false],
  );
});

test('keeps the run active past the deadline while a background subagent runs', async (t) => {
  const run = makeStopRun(t);
  const answer = await getStopAnswer(getStopInput(run, getPastDeadline(run), SUBAGENT));
  const report = readFileSync(join(run.state.runDirectory, 'return.md'), 'utf8');

  assert.ok(answer.kind === 'block');
  assert.match(answer.reason, new RegExp('^the afk run\'s time limit has passed and its report '
    + 'is written; the run ends at the first stop with no background subagent running\\. End '
    + `your turn now with this head as your last message:\n\nafk run ${
      run.state.runId }: time limit, `, 'u'));
  assert.equal(answer.notice, undefined);
  assert.match(report, new RegExp(`afk run ${ run.state.runId }: time limit, `, 'u'));
  assert.deepEqual(
    [readRunState(run.dataDir, run.sessionId), existsSync(getActiveMarkerPath(run.pluginDataDir))],
    [{ kind: 'run', state: run.state }, true],
  );
});

test('blocks a stop past the deadline once for each head it gives', async (t) => {
  const run = makeStopRun(t);
  const time = getPastDeadline(run);
  const first = await getStopAnswer(getStopInput(run, time, SUBAGENT));
  const again = await getStopAnswer(getStopInput(run, time, SUBAGENT));

  appendRunRow(run.state.runDirectory, SKIP_ROW, time);
  const changed = await getStopAnswer(getStopInput(run, time, SUBAGENT));
  const changedAgain = await getStopAnswer(getStopInput(run, time, SUBAGENT));

  assert.deepEqual(
    [first.kind, again, changed.kind, changedAgain],
    ['block', { kind: 'pass', detail: undefined }, 'block', { kind: 'pass', detail: undefined }],
  );
  assert.ok(changed.kind === 'block');
  assert.match(changed.reason, /Skipped steps: 1\./u);
  assert.deepEqual(readRunState(run.dataDir, run.sessionId), { kind: 'run', state: run.state });
});

test('ends the run as time-limit at the first stop after the subagent ends', async (t) => {
  const run = makeStopRun(t);
  const time = getPastDeadline(run);

  await getStopAnswer(getStopInput(run, time, SUBAGENT));
  await getStopAnswer(getStopInput(run, time, SUBAGENT));
  const answer = await getStopAnswer(getStopInput(run, time, FINISHED_SUBAGENT));
  const after = await getStopAnswer(getStopInput(run, time));

  assert.ok(answer.kind === 'block');
  assert.match(answer.reason, /^the afk run has ended and its report is written\. /u);
  assert.equal(answer.notice, TIME_LIMIT_NOTICE);
  assert.deepEqual(after, { kind: 'pass', detail: undefined });
  assert.deepEqual(
    [readRunState(run.dataDir, run.sessionId), existsSync(getActiveMarkerPath(run.pluginDataDir))],
    [{ kind: 'run', state: { ...run.state, endedAt: time, endReason: 'time-limit' } }, false],
  );
});

test('keeps the run active and passes past the deadline with no report to give', async (t) => {
  const run = makeStopRun(t);

  writeFileSync(join(run.state.runDirectory, 'refs.json'), '{');
  const answer = await getStopAnswer(getStopInput(run, getPastDeadline(run), SUBAGENT));

  assert.equal(answer.kind, 'pass');
  assert.match(answer.detail ?? '', /^the report cannot be written: .*refs\.json/u);
  assert.deepEqual(readRunState(run.dataDir, run.sessionId), { kind: 'run', state: run.state });
});

test('judges a stop at the deadline itself by the finish list', async (t) => {
  const run = makeStopRun(t);

  // A direction check a minute before keeps the direction facts from being due.
  appendRunRow(run.state.runDirectory, DIRECTION_CHECK, getMinuteBefore(run.state.deadline));
  const answer = await getStopAnswer(getStopInput(run, run.state.deadline));

  assert.ok(answer.kind === 'block');
  assert.match(answer.reason, /^the afk run goes on, and the finish check refuses finish\.json: /u);
  assert.deepEqual(readRunState(run.dataDir, run.sessionId), { kind: 'run', state: run.state });
});

test('writes the report and passes while a background subagent runs', async (t) => {
  const run = makeStopRun(t);
  const answer = await getStopAnswer(getStopInput(run, run.state.startedAt, SUBAGENT));

  assert.deepEqual(answer, { kind: 'pass', detail: undefined });
  assert.equal(existsSync(join(run.state.runDirectory, 'return.md')), true);
  assert.deepEqual(readRunState(run.dataDir, run.sessionId), { kind: 'run', state: run.state });
});

test('answers a running workflow as a running subagent before the deadline', async (t) => {
  const subagent = await getBackgroundAnswer(t, SUBAGENT, (run) => run.state.startedAt);
  const workflow = await getBackgroundAnswer(t, WORKFLOW, (run) => run.state.startedAt);

  assert.deepEqual(workflow, subagent);
});

test('answers a running workflow as a running shell task past the deadline', async (t) => {
  const shell = await getBackgroundAnswer(t, SHELL, getPastDeadline);
  const workflow = await getBackgroundAnswer(t, WORKFLOW, getPastDeadline);

  assert.deepEqual(workflow, shell);
});

test('counts no workflow whose status is not running', async (t) => {
  const run = makeStopRun(t);
  const time = getPastDeadline(run);
  const before = await getStopAnswer(getStopInput(run, run.state.startedAt, FINISHED_WORKFLOW));
  const past = await getStopAnswer(getStopInput(run, time, FINISHED_WORKFLOW));

  assert.ok(before.kind === 'block');
  assert.match(before.reason, /^the afk run goes on, and the finish check refuses finish\.json: /u);
  assert.ok(past.kind === 'block');
  assert.match(past.reason, /^the afk run has ended and its report is written\. /u);
  assert.deepEqual(
    readRunState(run.dataDir, run.sessionId),
    { kind: 'run', state: { ...run.state, endedAt: time, endReason: 'time-limit' } },
  );
});

test('passes a stop before the deadline while only a shell task runs', async (t) => {
  const run = makeStopRun(t);
  const answer = await getStopAnswer(getStopInput(run, run.state.startedAt, SHELL));

  assert.deepEqual(answer, { kind: 'pass', detail: undefined });
  assert.equal(existsSync(join(run.state.runDirectory, 'return.md')), true);
  assert.deepEqual(readRunState(run.dataDir, run.sessionId), { kind: 'run', state: run.state });
});

test('ends the run as finished while only a shell task runs and every item passes', async (t) => {
  const run = makeStopRun(t);
  const time = run.state.startedAt;

  writeFinish(run, PASSING);
  const answer = await getStopAnswer(getStopInput(run, time, SHELL));

  assert.ok(answer.kind === 'block');
  assert.match(answer.reason, new RegExp(`\n\nafk run ${ run.state.runId }: finished, `, 'u'));
  assert.deepEqual(
    [readRunState(run.dataDir, run.sessionId), existsSync(getActiveMarkerPath(run.pluginDataDir))],
    [{ kind: 'run', state: { ...run.state, endedAt: time, endReason: 'finished' } }, false],
  );
});

test('checks and passes a stop while only a shell task runs and an item fails', async (t) => {
  const run = makeStopRun(t);

  writeFinish(run, FAILING);
  const answer = await getStopAnswer(getStopInput(run, run.state.startedAt, SHELL));

  assert.deepEqual(answer, { kind: 'pass', detail: undefined });
  assert.deepEqual(
    [
      existsSync(join(run.state.runDirectory, 'finish-results.json')),
      readRunState(run.dataDir, run.sessionId),
    ],
    [true, { kind: 'run', state: run.state }],
  );
});

test('passes at once a stop while only a shell task and another check run', BOUNDED, async (t) => {
  const run = makeStopRun(t);

  writeFinish(run, PASSING);
  writeFileSync(join(run.state.runDirectory, LOCK), String(process.pid));
  const answer = await getStopAnswer(getStopInput(run, run.state.startedAt, SHELL));

  assert.deepEqual(answer, { kind: 'pass', detail: undefined });
  assert.deepEqual(readRunState(run.dataDir, run.sessionId), { kind: 'run', state: run.state });
});

test(
  'starts the count of unchanged stops again at a shell stop that finds the run waiting',
  async (t) => {
    const run = makeStopRun(t);
    const time = run.state.startedAt;
    const lastStop = join(run.dataDir, 'sessions', run.sessionId, 'autonomia', 'afk-stop.json');

    writeFinish(run, FAILING);
    await getStopAnswer(getStopInput(run, time));
    await getStopAnswer(getStopInput(run, time));
    appendRunRow(run.state.runDirectory, ASK_ROW, time);
    writeFileSync(join(run.projectRoot, 'new.txt'), 'new\n');
    const answer = await getStopAnswer(getStopInput(run, time, SHELL));

    assert.deepEqual(
      [getWaitPass(answer), readRunState(run.dataDir, run.sessionId), existsSync(lastStop)],
      [PASS, { kind: 'run', state: run.state }, false],
    );
  },
);

test('passes a stop while a subagent and a shell task run and every item passes', async (t) => {
  const run = makeStopRun(t);

  writeFinish(run, PASSING);
  const answer = await getStopAnswer(getStopInput(run, run.state.startedAt, SUBAGENT_AND_SHELL));

  assert.deepEqual(answer, { kind: 'pass', detail: undefined });
  assert.deepEqual(readRunState(run.dataDir, run.sessionId), { kind: 'run', state: run.state });
});

test('ends the run as time-limit past the deadline while only a shell task runs', async (t) => {
  const run = makeStopRun(t);
  const time = getPastDeadline(run);
  const answer = await getStopAnswer(getStopInput(run, time, SHELL));

  assert.ok(answer.kind === 'block');
  assert.match(answer.reason, /^the afk run has ended and its report is written\. /u);
  assert.deepEqual(
    [readRunState(run.dataDir, run.sessionId), existsSync(getActiveMarkerPath(run.pluginDataDir))],
    [{ kind: 'run', state: { ...run.state, endedAt: time, endReason: 'time-limit' } }, false],
  );
});

test('ends the run as finished when every item passes and blocks with the head', async (t) => {
  const run = makeStopRun(t);
  const time = run.state.startedAt;

  writeFinish(run, PASSING);
  const answer = await getStopAnswer(getStopInput(run, time));

  assert.ok(answer.kind === 'block');
  assert.match(answer.reason, new RegExp(`\n\nafk run ${ run.state.runId }: finished, `, 'u'));
  assert.equal(
    answer.notice,
    'The /afk run has ended (finished); this session is no longer in afk mode.',
  );
  assert.deepEqual(
    [readRunState(run.dataDir, run.sessionId), existsSync(getActiveMarkerPath(run.pluginDataDir))],
    [{ kind: 'run', state: { ...run.state, endedAt: time, endReason: 'finished' } }, false],
  );
});

test('keeps a run whose time is not used, and ends it in its last part', async (t) => {
  const run = makeStopRun(t);

  writeFinish(run, {
    items: [
      ...PASSING.items,
      { id: 'F2', text: 'the time left goes to defects', check: { kind: 'time-used' } },
    ],
    fences: [],
  });
  const early = await getStopAnswer(getStopInput(run, getLater(run, 20)));
  const late = await getStopAnswer(getStopInput(run, getLater(run, (11 * 60) + 15)));

  assert.ok(early.kind === 'block' && late.kind === 'block');
  assert.match(early.reason, /^F2 fail: the run has time left for its goal, and the item passes /mu);
  assert.equal(
    late.notice,
    'The /afk run has ended (finished); this session is no longer in afk mode.',
  );
});

test('ends the run as held when every failing item is held', async (t) => {
  const run = makeStopRun(t);
  const time = run.state.startedAt;

  writeFinish(run, PUSHING, HOLD_ROWS);
  const answer = await getStopAnswer(getStopInput(run, time));

  assert.ok(answer.kind === 'block');
  assert.match(answer.reason, new RegExp(`\n\nafk run ${ run.state.runId }: held, `, 'u'));
  assert.equal(
    answer.notice,
    'The /afk run has ended (held); this session is no longer in afk mode.',
  );
  assert.deepEqual(
    readRunState(run.dataDir, run.sessionId),
    { kind: 'run', state: { ...run.state, endedAt: time, endReason: 'held' } },
  );
});

test('lets a waiting run\'s stop pass with no finish check', async (t) => {
  const run = makeStopRun(t);
  const time = run.state.startedAt;
  const marker = join(makeTempDir(t), 'marker.txt');

  writeFinish(run, getMarking(marker, ['F1']));
  await getStopAnswer(getStopInput(run, time));
  appendRunRow(run.state.runDirectory, ASK_ROW, time);
  const answer = await getStopAnswer(getStopInput(run, time));

  assert.deepEqual(getWaitPass(answer), PASS);
  assert.deepEqual(
    [countMarks(marker), readRunState(run.dataDir, run.sessionId)],
    [1, { kind: 'run', state: run.state }],
  );
});

test('runs the finish check once and passes a waiting run after the tree changes', async (t) => {
  const run = makeStopRun(t);
  const time = run.state.startedAt;
  const marker = join(makeTempDir(t), 'marker.txt');

  writeFinish(run, getMarking(marker, ['F1']));
  await getStopAnswer(getStopInput(run, time));
  appendRunRow(run.state.runDirectory, ASK_ROW, time);
  writeFileSync(join(run.projectRoot, 'new.txt'), 'new\n');
  const answer = await getStopAnswer(getStopInput(run, time));

  assert.deepEqual([getWaitPass(answer), countMarks(marker)], [PASS, 2]);
});

test('runs the finish check once and passes a run revised after its last check', async (t) => {
  const run = makeStopRun(t);
  const time = run.state.startedAt;
  const later = new Date(Date.parse(time) + SECOND_MS).toISOString();
  const marker = join(makeTempDir(t), 'marker.txt');

  writeFinish(run, getMarking(marker, ['F1']));
  await getStopAnswer(getStopInput(run, time));
  appendRunRow(run.state.runDirectory, getSameRevision(run), later);
  appendRunRow(run.state.runDirectory, ASK_ROW, later);
  const answer = await getStopAnswer(getStopInput(run, later));

  assert.deepEqual([getWaitPass(answer), countMarks(marker)], [PASS, 2]);
});

test(
  'runs the finish check at a waiting stop after a newer hold row and ends the run as held',
  async (t) => {
    const run = makeStopRun(t);
    const time = run.state.startedAt;
    const later = new Date(Date.parse(time) + SECOND_MS).toISOString();

    writeFinish(run, PUSHING, [SKIP_ROW]);
    await getStopAnswer(getStopInput(run, time));
    appendRunRow(run.state.runDirectory, ASK_ROW, time);
    appendRunRow(run.state.runDirectory, HOLD_ROW, later);
    const answer = await getStopAnswer(getStopInput(run, later));

    assert.ok(answer.kind === 'block');
    assert.match(answer.reason, new RegExp(`\n\nafk run ${ run.state.runId }: held, `, 'u'));
    assert.deepEqual(
      readRunState(run.dataDir, run.sessionId),
      { kind: 'run', state: { ...run.state, endedAt: later, endReason: 'held' } },
    );
  },
);

test(
  'runs the finish check at a waiting stop after a hold row the check did not read',
  async (t) => {
    const run = makeStopRun(t);
    const time = run.state.startedAt;
    const later = new Date(Date.parse(time) + SECOND_MS).toISOString();
    const latest = new Date(Date.parse(later) + SECOND_MS).toISOString();

    // The check reads the skip row, timed after the hold row it does not read.
    writeFinish(run, PUSHING, [{ ...SKIP_ROW, time: latest }]);
    await getStopAnswer(getStopInput(run, time));
    appendRunRow(run.state.runDirectory, ASK_ROW, time);
    appendRunRow(run.state.runDirectory, HOLD_ROW, later);
    const answer = await getStopAnswer(getStopInput(run, latest));

    assert.ok(answer.kind === 'block');
    assert.match(answer.reason, new RegExp(`\n\nafk run ${ run.state.runId }: held, `, 'u'));
    assert.deepEqual(
      readRunState(run.dataDir, run.sessionId),
      { kind: 'run', state: { ...run.state, endedAt: latest, endReason: 'held' } },
    );
  },
);

test(
  'runs the finish check once and passes a waiting run after a newer verdict row',
  async (t) => {
    const run = makeStopRun(t);
    const time = run.state.startedAt;
    const later = new Date(Date.parse(time) + SECOND_MS).toISOString();
    const marker = join(makeTempDir(t), 'marker.txt');

    writeFinish(run, getMarking(marker, ['F1']));
    await getStopAnswer(getStopInput(run, time));
    appendRunRow(run.state.runDirectory, ASK_ROW, time);
    appendRunRow(run.state.runDirectory, VERDICT_ROW, later);
    const answer = await getStopAnswer(getStopInput(run, later));

    assert.deepEqual([getWaitPass(answer), countMarks(marker)], [PASS, 2]);
  },
);

test('runs the finish check and blocks once a reply row ends the ask', async (t) => {
  const run = makeStopRun(t);
  const time = run.state.startedAt;
  const marker = join(makeTempDir(t), 'marker.txt');

  writeFinish(run, getMarking(marker, ['F1']));
  await getStopAnswer(getStopInput(run, time));
  appendRunRow(run.state.runDirectory, ASK_ROW, time);
  await getStopAnswer(getStopInput(run, time));
  appendRunRow(run.state.runDirectory, { kind: 'reply' }, time);
  const answer = await getStopAnswer(getStopInput(run, time));

  assert.deepEqual([answer.kind, countMarks(marker)], ['block', 2]);
});

test(
  'runs the finish check and blocks once a same-time reply ends an ask of results with no lastRow',
  async (t) => {
    const run = makeStopRun(t);
    const time = run.state.startedAt;
    const marker = join(makeTempDir(t), 'marker.txt');
    const resultsPath = join(run.state.runDirectory, 'finish-results.json');

    writeFinish(run, getMarking(marker, ['F1']));
    appendRunRow(run.state.runDirectory, ASK_ROW, time);
    await getStopAnswer(getStopInput(run, time));
    const results = readFinishResults(run.state.runDirectory);

    assert.ok(results.kind === 'read');
    writeFileSync(resultsPath, JSON.stringify({ ...results.value, lastRow: undefined }));
    appendRunRow(run.state.runDirectory, { kind: 'reply' }, time);
    const answer = await getStopAnswer(getStopInput(run, time));

    assert.deepEqual([answer.kind, countMarks(marker)], ['block', 2]);
  },
);

test('runs the finish check once after a reply when the item is asked again', async (t) => {
  const run = makeStopRun(t);
  const time = run.state.startedAt;
  const later = new Date(Date.parse(time) + SECOND_MS).toISOString();
  const marker = join(makeTempDir(t), 'marker.txt');

  writeFinish(run, getMarking(marker, ['F1']));
  await getStopAnswer(getStopInput(run, time));
  appendRunRow(run.state.runDirectory, ASK_ROW, time);
  await getStopAnswer(getStopInput(run, time));
  appendRunRow(run.state.runDirectory, { kind: 'reply' }, later);
  appendRunRow(run.state.runDirectory, ASK_ROW, later);
  const answer = await getStopAnswer(getStopInput(run, later));

  assert.deepEqual([getWaitPass(answer), countMarks(marker)], [PASS, 2]);
});

test('runs the finish check and blocks while a failing item no ask holds', async (t) => {
  const run = makeStopRun(t);
  const time = run.state.startedAt;
  const marker = join(makeTempDir(t), 'marker.txt');

  writeFinish(run, getMarking(marker, ['F1', 'F2']));
  await getStopAnswer(getStopInput(run, time));
  appendRunRow(run.state.runDirectory, ASK_ROW, time);
  const answer = await getStopAnswer(getStopInput(run, time));

  assert.deepEqual([answer.kind, countMarks(marker)], ['block', 4]);
});

test('ends a waiting run as time-limit past the deadline', async (t) => {
  const run = makeStopRun(t);
  const time = getPastDeadline(run);

  writeFinish(run, getMarking(join(makeTempDir(t), 'marker.txt'), ['F1']));
  await getStopAnswer(getStopInput(run, run.state.startedAt));
  appendRunRow(run.state.runDirectory, ASK_ROW, run.state.startedAt);
  const answer = await getStopAnswer(getStopInput(run, time));

  assert.ok(answer.kind === 'block');
  assert.match(answer.reason, /^the afk run has ended and its report is written\. /u);
  assert.deepEqual(
    readRunState(run.dataDir, run.sessionId),
    { kind: 'run', state: { ...run.state, endedAt: time, endReason: 'time-limit' } },
  );
});

test('ends the run and blocks with the cause when its report cannot be written', async (t) => {
  const run = makeStopRun(t);
  const time = getPastDeadline(run);

  writeFileSync(join(run.state.runDirectory, 'refs.json'), '{');
  const answer = await getStopAnswer(getStopInput(run, time));

  assert.ok(answer.kind === 'block');
  assert.match(answer.reason, /^the afk run has ended, but its report cannot be written: .*refs\.json/u);
  assert.equal(answer.notice, TIME_LIMIT_NOTICE);
  assert.deepEqual(
    readRunState(run.dataDir, run.sessionId),
    { kind: 'run', state: { ...run.state, endedAt: time, endReason: 'time-limit' } },
  );
});

test('writes the report on StopFailure and changes nothing else', async (t) => {
  const run = makeStopRun(t);
  const fields = { hook_event_name: 'StopFailure', error: 'server_error' };
  const answer = await getStopAnswer(getStopInput(run, getPastDeadline(run), fields));

  assert.deepEqual(answer, { kind: 'pass', detail: undefined });
  assert.equal(existsSync(join(run.state.runDirectory, 'return.md')), true);
  assert.deepEqual(
    [readRunState(run.dataDir, run.sessionId), existsSync(getActiveMarkerPath(run.pluginDataDir))],
    [{ kind: 'run', state: run.state }, true],
  );
});

test('blocks with the cause when the hook crashes before the deadline', async (t) => {
  const run = makeStopRun(t);

  writeFinish(run, PASSING);
  renameSync(join(run.projectRoot, '.git'), join(run.projectRoot, 'git-moved'));
  const answer = await getStopAnswer(getStopInput(run, run.state.startedAt));

  assert.ok(answer.kind === 'block');
  assert.match(answer.reason, /^the afk stop hook crashed: .+\. The run goes on: /u);
  assert.match(answer.detail ?? '', /^crashed: .+; tell the person$/u);
  assert.equal(answer.notice, undefined);
});

test('passes the fourth crash in a row, naming the count, and keeps the run active', async (t) => {
  const run = makeStopRun(t);
  const input = getStopInput(run, run.state.startedAt);

  writeFinish(run, PASSING);
  renameSync(join(run.projectRoot, '.git'), join(run.projectRoot, 'git-moved'));
  const answers = [];

  for (let stop = 0; stop < 4; stop += 1) {
    answers.push(await getStopAnswer(input));
  }

  assert.deepEqual(answers.map(({ kind }) => kind), ['block', 'block', 'block', 'pass']);
  assert.match(
    answers[3]?.detail ?? '',
    /^crashed: .+; 4 crashes in a row, so the stop is let through and the run stays active; tell the person$/u,
  );
  assert.deepEqual(readRunState(run.dataDir, run.sessionId), { kind: 'run', state: run.state });
});

test('starts the count of crashes again after a stop with no crash', async (t) => {
  const run = makeStopRun(t);
  const input = getStopInput(run, run.state.startedAt);
  const git = join(run.projectRoot, '.git');
  const moved = join(run.projectRoot, 'git-moved');
  const kinds = [];

  writeFinish(run, PASSING);
  renameSync(git, moved);

  for (let stop = 0; stop < 3; stop += 1) {
    kinds.push((await getStopAnswer(input)).kind);
  }

  renameSync(moved, git);
  kinds.push((await getStopAnswer(getStopInput(run, run.state.startedAt, PLAN))).kind);
  renameSync(git, moved);

  for (let stop = 0; stop < 3; stop += 1) {
    kinds.push((await getStopAnswer(input)).kind);
  }

  assert.deepEqual(kinds, ['block', 'block', 'block', 'pass', 'block', 'block', 'block']);
});

test('sets the count of crashes to 0 at a stop of a session with no active run', async (t) => {
  const dataDir = makeTempDir(t);
  const crashes = join(dataDir, 'sessions', 's1', 'autonomia', 'afk-stop-crashes');
  const stop = { session_id: 's1', hook_event_name: 'Stop' };

  mkdirSync(dirname(crashes), { recursive: true });
  writeFileSync(crashes, '3\n');
  await getStopAnswer({
    stdinText: JSON.stringify(stop),
    pluginDataDir: dataDir,
    dataDir,
    env: process.env,
    time: ENDED_AT,
  });

  assert.equal(existsSync(crashes), false);
});

test('removes the count of failed turns at a Stop of the run', async (t) => {
  const run = makeStopRun(t);
  const target = { dataDir: run.dataDir, sessionId: run.sessionId };

  countStopFailures(target, run.state.runId, run.state.startedAt);
  await getStopAnswer(getStopInput(run, run.state.startedAt));

  assert.equal(readStopFailures(target), undefined);
});

test('removes the count of failed turns at a Stop of a session with no run', async (t) => {
  const dataDir = makeTempDir(t);
  const target = { dataDir, sessionId: 's1' };
  const stop = { session_id: 's1', hook_event_name: 'Stop' };

  countStopFailures(target, 'r1', ENDED_AT);
  await getStopAnswer({
    stdinText: JSON.stringify(stop),
    pluginDataDir: dataDir,
    dataDir,
    env: process.env,
    time: ENDED_AT,
  });

  assert.equal(readStopFailures(target), undefined);
});

test('removes the count of failed turns at a Stop the hook crashes on', async (t) => {
  const run = makeStopRun(t);
  const target = { dataDir: run.dataDir, sessionId: run.sessionId };

  writeFinish(run, PASSING);
  renameSync(join(run.projectRoot, '.git'), join(run.projectRoot, 'git-moved'));
  countStopFailures(target, run.state.runId, run.state.startedAt);
  const answer = await getStopAnswer(getStopInput(run, run.state.startedAt));

  assert.equal(answer.kind, 'block');
  assert.equal(readStopFailures(target), undefined);
});

test('keeps the count of failed turns on a StopFailure', async (t) => {
  const run = makeStopRun(t);
  const target = { dataDir: run.dataDir, sessionId: run.sessionId };
  const fields = { hook_event_name: 'StopFailure', error: 'server_error' };

  countStopFailures(target, run.state.runId, run.state.startedAt);
  await getStopAnswer(getStopInput(run, run.state.startedAt, fields));

  assert.deepEqual(
    readStopFailures(target),
    { runId: run.state.runId, failures: 1, failedAt: run.state.startedAt },
  );
});

test('keeps the judged answer when the count of crashes cannot be removed', async (t) => {
  const run = makeStopRun(t);
  const crashes = join(run.dataDir, 'sessions', run.sessionId, 'autonomia', 'afk-stop-crashes');

  // A directory holding a file in place of the count makes its removal throw.
  mkdirSync(crashes);
  writeFileSync(join(crashes, 'file'), '');
  const answer = await getStopAnswer(getStopInput(run, run.state.startedAt));

  assert.ok(answer.kind === 'block');
  assert.match(answer.reason, /^the afk run goes on, and the finish check refuses finish\.json: /u);
});

test('passes a crash whose count cannot be kept', async (t) => {
  const run = makeStopRun(t);

  writeFinish(run, PASSING);
  renameSync(join(run.projectRoot, '.git'), join(run.projectRoot, 'git-moved'));
  // A directory in place of the count makes its read throw EISDIR.
  mkdirSync(join(run.dataDir, 'sessions', run.sessionId, 'autonomia', 'afk-stop-crashes'));
  const answer = await getStopAnswer(getStopInput(run, run.state.startedAt));

  assert.equal(answer.kind, 'pass');
  assert.match(answer.detail ?? '', /^crashed: .+; the count of crashes in a row cannot be kept, /u);
});

test('blocks with the cause when the fallback count cannot be reset in a run', async (t) => {
  const run = makeStopRun(t);
  const fallbacks = join(run.pluginDataDir, 'afk-stop-fallbacks');

  // A directory holding a file in place of the count makes its removal throw.
  mkdirSync(fallbacks);
  writeFileSync(join(fallbacks, 'file'), '');
  const answer = await getStopAnswer(getStopInput(run, run.state.startedAt));

  assert.ok(answer.kind === 'block');
  assert.match(answer.reason, /^the afk stop hook crashed: .+\. The run goes on: /u);
});

test('passes a crash past the deadline', async (t) => {
  const run = makeStopRun(t);
  const staging = `${ getRunStatePath(run.dataDir, run.sessionId) }.${ String(process.pid) }.new`;

  // A directory where the state's writer puts its staging file makes the
  // end's write throw EISDIR.
  mkdirSync(staging);
  const answer = await getStopAnswer(getStopInput(run, getPastDeadline(run)));

  assert.equal(answer.kind, 'pass');
  assert.match(answer.detail ?? '', /^crashed: .+; tell the person$/u);
});

test('passes a crash after the run has ended', async (t) => {
  const run = makeStopRun(t);
  const marker = getActiveMarkerPath(run.pluginDataDir);
  const time = getPastDeadline(run);

  // A marker that is a directory holding a file makes its removal throw
  // after the state is ended.
  rmSync(marker);
  mkdirSync(marker);
  writeFileSync(join(marker, 'file'), '');
  const answer = await getStopAnswer(getStopInput(run, time));

  assert.equal(answer.kind, 'pass');
  assert.match(answer.detail ?? '', /^crashed: .+; tell the person$/u);
  assert.deepEqual(
    readRunState(run.dataDir, run.sessionId),
    { kind: 'run', state: { ...run.state, endedAt: time, endReason: 'time-limit' } },
  );
});

test('sets the fallback count to 0 at every run, with no stop in its input too', async (t) => {
  const dataDir = makeTempDir(t);
  const fallbacks = join(dataDir, 'afk-stop-fallbacks');

  writeFileSync(fallbacks, '2\n');
  await getStopAnswer({
    stdinText: '{}',
    pluginDataDir: dataDir,
    dataDir,
    env: process.env,
    time: ENDED_AT,
  });

  assert.equal(existsSync(fallbacks), false);
});

test('sets the fallback count to 0 and passes when the run state cannot be read', async (t) => {
  const run = makeStopRun(t);
  const fallbacks = join(run.pluginDataDir, 'afk-stop-fallbacks');
  const path = getRunStatePath(run.dataDir, run.sessionId);

  // A directory in place of the state makes its read throw EISDIR.
  rmSync(path);
  mkdirSync(path);
  writeFileSync(fallbacks, '2\n');
  const answer = await getStopAnswer(getStopInput(run, run.state.startedAt));

  assert.equal(answer.kind, 'pass');
  assert.match(answer.detail ?? '', /^the run state cannot be read: .+; the stop is let through$/u);
  assert.equal(existsSync(fallbacks), false);
});

test('passes a stop whose run state is not valid, naming the file', async (t) => {
  const run = makeStopRun(t);
  const path = getRunStatePath(run.dataDir, run.sessionId);

  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, '{');
  const answer = await getStopAnswer(getStopInput(run, run.state.startedAt));

  assert.deepEqual(answer, {
    kind: 'pass',
    detail: `${ path } is not a run state; the stop is let through`,
  });
});

test('passes a stop whose run state lacks its plugin data directory', async (t) => {
  const run = makeStopRun(t);
  const path = getRunStatePath(run.dataDir, run.sessionId);
  const rest = Object.entries(run.state).filter(([name]) => name !== 'pluginDataDir');

  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(Object.fromEntries(rest)));
  const answer = await getStopAnswer(getStopInput(run, run.state.startedAt));

  assert.deepEqual(answer, {
    kind: 'pass',
    detail: `${ path } is not a run state; the stop is let through`,
  });
});

test('passes an input that is not a stop, naming the cause', async (t) => {
  const dataDir = makeTempDir(t);
  const answer = await getStopAnswer({
    stdinText: '{"hook_event_name":"PreToolUse","session_id":"s1"}',
    pluginDataDir: dataDir,
    dataDir,
    env: process.env,
    time: ENDED_AT,
  });

  assert.deepEqual(answer, {
    kind: 'pass',
    detail: 'stdin is not a Stop or StopFailure input with session_id; the stop is let through',
  });
});

// The answer of a stop that passes as a wait, without the notice that says so.
function getWaitPass(answer: StopAnswer): StopAnswer {
  assert.ok(answer.kind === 'pass');
  assert.match(answer.notice ?? '', /^AFK is waiting for you since /u);

  return { kind: answer.kind, detail: answer.detail };
}

// A finish list of items with the ids, failing unless the exit code is 0,
// each adding a line to the marker, a file outside the project, when its
// command runs.
function getMarking(marker: string, ids: readonly string[], exitCode = 3): object {
  const command = `echo ran >> ${ JSON.stringify(marker) }; exit ${ String(exitCode) }`;
  const check = { kind: 'command', command };

  return { items: ids.map((id) => ({ id, text: 'fails', check })), fences: [] };
}

// The lines of the marker: how many times an item's command ran.
function countMarks(marker: string): number {
  return readFileSync(marker, 'utf8').split('\n').length - 1;
}

// An active run bound to a plan whose slice S01 a launch of the run's session
// names, so its slice S02 is ready and unstarted.
function makeReadyRun(t: TestContext): AfkRun {
  const run = makeStopRun(t, { state: { plan: READY_PLAN, planSource: 'prompt-log' } });
  const path = join(run.projectRoot, '.yapus', 'plans', READY_PLAN, 'plan.md');

  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, [
    '## Slices',
    '',
    '| Id | Files | Needs |',
    '|---|---|---|',
    '| S01 | `a.ts` | none |',
    '| S02 | `b.ts` | none |',
    '',
  ].join('\n'));
  recordAgentRow(run.dataDir, {
    time: run.state.startedAt,
    hook: 'launch',
    sessionId: run.sessionId,
    subject: 'orchestra:finisher',
    allowed: true,
    reason: '',
    description: '[deep] S01 build a',
    toolUseId: 'toolu_1',
    promptId: undefined,
    model: undefined,
    effort: undefined,
    callerId: undefined,
  });

  return run;
}

// Whether record.jsonl holds a ready check row.
function hasReadyRow(run: AfkRun): boolean {
  return readRunRows(run.state.runDirectory)
    .some(({ kind, fields }) => kind === 'check' && fields.scope === 'ready');
}

// Whether record.jsonl holds a direction check row.
function hasCheckRow(run: AfkRun): boolean {
  return readRunRows(run.state.runDirectory)
    .some(({ kind, fields }) => kind === 'check' && fields.scope === 'direction');
}

// The ISO time the minutes after the run's start.
function getLater(run: AfkRun, minutes: number): string {
  return new Date(Date.parse(run.state.startedAt) + minutes * MINUTE_MS).toISOString();
}

// A revision row of the run's finish.json as it stands.
function getSameRevision(run: AfkRun): NewRow {
  const text = readFileSync(join(run.state.runDirectory, 'finish.json'), 'utf8');

  return { kind: 'revision', hash: hashText(text), reason: 'again' };
}

// The answer a new run gives a stop with the fields at the time getTime
// gives, its run directory taken out, whether its state stays as it started
// and whether the marker of an active run stays.
async function getBackgroundAnswer(
  t: TestContext,
  fields: object,
  getTime: typeof getPastDeadline,
): Promise<unknown[]> {
  const run = makeStopRun(t);
  const answer = await getStopAnswer(getStopInput(run, getTime(run), fields));
  const isUnchanged = isDeepStrictEqual(
    readRunState(run.dataDir, run.sessionId),
    { kind: 'run', state: run.state },
  );

  return [
    JSON.stringify(answer)
      .replaceAll(run.state.runDirectory, '<run>')
      .replaceAll(run.state.runId, '<run id>')
      .replaceAll(getRunName(run.state.runDirectory), '<run name>'),
    isUnchanged,
    existsSync(getActiveMarkerPath(run.pluginDataDir)),
  ];
}

// The ISO time a minute before the time.
function getMinuteBefore(time: string): string {
  return new Date(Date.parse(time) - MINUTE_MS).toISOString();
}
