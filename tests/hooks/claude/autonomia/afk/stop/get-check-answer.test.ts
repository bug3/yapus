import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import {
  appendRunRow,
} from '../../../../../../hooks/claude/autonomia/afk/record/append-run-row.ts';
import {
  getRunStatePath,
} from '../../../../../../hooks/claude/shared/afk/state/get-run-state-path.ts';
import {
  readRunState,
} from '../../../../../../hooks/claude/shared/afk/state/read-run-state.ts';
import {
  getStopAnswer,
} from '../../../../../../hooks/claude/autonomia/afk/stop/get-stop-answer.ts';
import {
  writeRunState,
} from '../../../../../../hooks/claude/autonomia/afk/state/write-run-state.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';
import { writeFinish } from '../finish/write-finish.ts';
import { getStopInput, makeStopRun } from './make-stop-run.ts';

const ENDED_AT = '2026-11-30T23:00:00.000Z';
const FAILING = {
  items: [
    { id: 'F1', text: 'passes', check: { kind: 'command', command: 'true' } },
    { id: 'F2', text: 'fails', check: { kind: 'command', command: 'echo broken; exit 3' } },
  ],
  fences: [],
};
const REVIEWED = {
  items: [{ id: 'F1', text: 'reads well', check: { kind: 'review', paths: ['docs/**'] } }],
  fences: [],
};
const WORK = 'Nobody will answer a question now: take the first step of the run text\'s '
  + 'decision order that answers it (a step the guard skips or refuses, which you leave to the '
  + 'guard unless it names a retry, a step the agreement or the plan leaves to the person, an '
  + 'item that needs the person\'s own act or a finish line out of reach after repair, each of '
  + 'these three asked on its finish items with `record ask` or, with none, recorded as left to '
  + 'the person, the agreement, the plan or the project, a precedent `record search` finds, your '
  + 'own recommendation), record a decision you take with '
  + '`record decide` and go on. A failed check is work to repair; in the three cases of the '
  + 'decision order that need the person, use `record ask` on its items instead, and the stop '
  + 'passes once every item that does not pass is asked or held. Run the finish check of the '
  + 'run text as your next step, then repair what it shows.';
const GO_ON = 'the afk run goes on: an item of the finish list fails that is neither asked nor '
  + 'held.';
const APPROACH = '3 stops in a row changed neither the tree nor the finish results; record with '
  + '`record decide` the other approach you take now.';
const BUSY = 'the afk run goes on, and a finish check of the run is still running. End your turn '
  + 'again once that check has ended; the Stop hook then runs the finish check.';
// The 1200 s a stop waits for another check: 3600 s of timeout less 2100 s
// for its own check and 300 s of margin.
const STOP_WAIT_MS = 1200 * 1000;
const SECOND_MS = 1000;
const HOLD_MS = 300;
const LOCK = 'finish-results.json.lock';
// A stop that never gives up fails instead of waiting for good.
const BOUNDED = { timeout: 10000 };
// A line of an item the guard kept from running as a file of the run, read
// as its id and "run file".
const RUN_FILE = /^(F\d+) guarded, not run: \S+ is a file of the run, .*$/u;
const REVIEW_LIMIT = 'F1 has had three reviews past the launch limit, and the run has no more '
  + 'for it, whatever its line says: record with `record revise` a command check that tests the '
  + 'same thing or, when no command can, repair what the last REWORK names and ask on the item '
  + 'with `record ask`.';

test('blocks a failing item with its lines and the reminder that a failure is work', async (t) => {
  const run = makeStopRun(t);

  writeFinish(run, FAILING);
  const answer = await getStopAnswer(getStopInput(run, run.state.startedAt));

  assert.deepEqual(answer, {
    kind: 'block',
    reason: [
      GO_ON,
      'F1 pass',
      'F2 fail, exit 3',
      '    broken',
      '1 of 2 items pass or are held',
      WORK,
    ].join('\n'),
    detail: undefined,
    notice: undefined,
  });
});

test('runs no item that writes, deletes or links into the plugin or state dir', async (t) => {
  const plugins = join(makeTempDir(t), 'plugins');
  const pluginDataDir = join(plugins, 'data', 'autonomia-inline');
  const states = join(makeTempDir(t), 'state');
  const dataDir = join(states, 'inline');
  const run = makeStopRun(t, { state: { pluginDataDir } });
  const marker = join(pluginDataDir, 'afk-active');
  const mode = join(dataDir, 'global', 'orchestra', 'mode');
  const commands = [
    `echo x > ${ marker }`,
    `rm ${ marker }`,
    `rm -rf ${ plugins }`,
    `echo x > ${ join('data-link', 'afk-active') }`,
    `echo x > ${ mode }`,
    `rm ${ mode }`,
    `rm -rf ${ states }`,
    `echo x > ${ join('state-link', 'mode') }`,
  ];

  writeRunState(dataDir, run.sessionId, run.state);
  mkdirSync(dirname(mode), { recursive: true });
  writeFileSync(mode, 'off\n');
  symlinkSync(pluginDataDir, join(run.projectRoot, 'data-link'));
  symlinkSync(dataDir, join(run.projectRoot, 'state-link'));
  writeFinish(run, {
    items: commands.map((command, index) => ({
      id: `F${ String(index + 1) }`,
      text: 'writes',
      check: { kind: 'command', command, limitSeconds: 10 },
    })),
    fences: [],
  });

  const answer = await getStopAnswer({ ...getStopInput(run, run.state.startedAt), dataDir });

  assert.deepEqual(
    {
      outcomes: getReason(answer).split('\n').slice(1, 10)
        .map((line) => line.replace(RUN_FILE, '$1 run file')),
      marker: readFileSync(marker, 'utf8'),
      mode: readFileSync(mode, 'utf8'),
    },
    {
      outcomes: [
        'F1 run file', 'F2 run file', 'F3 run file', 'F4 run file',
        'F5 run file', 'F6 run file', 'F7 run file', 'F8 run file',
        '0 of 8 items pass or are held',
      ],
      marker: `${ run.dataDir }\n`,
      mode: 'off\n',
    },
  );
});

test('blocks a finish.json the check refuses with its cause', async (t) => {
  const run = makeStopRun(t);

  writeFileSync(join(run.state.runDirectory, 'finish.json'), '{"items":[],"fences":[]}\n');
  const answer = await getStopAnswer(getStopInput(run, run.state.startedAt));

  assert.deepEqual(answer, {
    kind: 'block',
    reason: 'the afk run goes on, and the finish check refuses finish.json: finish.json has no '
      + `revision row; record it with record revise --reason <why>.\n${ WORK }`,
    detail: undefined,
    notice: undefined,
  });
});

test('blocks with the busy line while another check runs past the wait', BOUNDED, async (t) => {
  const run = makeStopRun(t);
  const lock = join(run.state.runDirectory, LOCK);
  const time = new Date(Date.now() - STOP_WAIT_MS - SECOND_MS).toISOString();

  writeFinish(run, FAILING);
  writeFileSync(lock, String(process.pid));
  const answer = await getStopAnswer(getStopInput(run, time));

  assert.deepEqual(answer, { kind: 'block', reason: BUSY, detail: undefined, notice: undefined });
  assert.deepEqual(
    [
      existsSync(join(run.state.runDirectory, 'finish-results.json')),
      existsSync(join(run.state.runDirectory, 'return.md')),
      readFileSync(lock, 'utf8'),
      getUnchangedStops(run.dataDir, run.sessionId),
    ],
    [false, true, String(process.pid), 0],
  );
});

test('waits for another check that ends within the wait, then checks', BOUNDED, async (t) => {
  const run = makeStopRun(t);
  const lock = join(run.state.runDirectory, LOCK);

  writeFinish(run, FAILING);
  writeFileSync(lock, String(process.pid));
  const answered = getStopAnswer(getStopInput(run, run.state.startedAt));

  await delay(HOLD_MS);
  rmSync(lock);

  assert.equal(getReason(await answered).startsWith(GO_ON), true);
});

test('writes the report as it stands at a blocked stop', async (t) => {
  const run = makeStopRun(t);

  writeFinish(run, FAILING);
  await getStopAnswer(getStopInput(run, run.state.startedAt));

  assert.equal(existsSync(join(run.state.runDirectory, 'return.md')), true);
});

test('passes and keeps the report of a run another writer ended during the check', async (t) => {
  const run = makeStopRun(t);
  const ended = { ...run.state, endedAt: ENDED_AT, endReason: 'off' } as const;
  const endedPath = join(makeTempDir(t), 'ended.json');
  const statePath = getRunStatePath(run.dataDir, run.sessionId);
  const report = join(run.state.runDirectory, 'return.md');
  // A finish command that ends the run as /afk off would, then fails.
  const script = 'import { copyFileSync } from \'node:fs\';\n'
    + `copyFileSync(${ JSON.stringify(endedPath) }, ${ JSON.stringify(statePath) });\n`
    + 'process.exit(1);\n';

  writeFileSync(endedPath, JSON.stringify(ended));
  writeFileSync(join(run.projectRoot, 'end-run.mjs'), script);
  writeFileSync(report, 'final\n');
  writeFinish(run, {
    items: [{ id: 'F1', text: 'ends', check: { kind: 'command', command: 'node end-run.mjs' } }],
    fences: [],
  });
  const answer = await getStopAnswer(getStopInput(run, run.state.startedAt));

  assert.deepEqual(
    [answer, readFileSync(report, 'utf8'), readRunState(run.dataDir, run.sessionId)],
    [{ kind: 'pass', detail: undefined }, 'final\n', { kind: 'run', state: ended }],
  );
});

test('adds the approach line at the third stop in a row with no change', async (t) => {
  const run = makeStopRun(t);
  const input = getStopInput(run, run.state.startedAt);

  writeFinish(run, FAILING);
  await getStopAnswer(input);
  await getStopAnswer(input);
  const third = await getStopAnswer(input);
  const fourth = await getStopAnswer(input);

  assert.deepEqual(
    [getReason(third).includes(APPROACH), getReason(fourth).endsWith(`${ APPROACH }\n${ WORK }`)],
    [false, true],
  );
  assert.equal(getUnchangedStops(run.dataDir, run.sessionId), 3);
});

test('counts the stops again from 0 after the tree changes', async (t) => {
  const run = makeStopRun(t);
  const input = getStopInput(run, run.state.startedAt);

  writeFinish(run, FAILING);
  await getStopAnswer(input);
  await getStopAnswer(input);
  await getStopAnswer(input);
  writeFileSync(join(run.projectRoot, 'new.txt'), 'new\n');
  const changed = await getStopAnswer(input);

  assert.equal(getReason(changed).includes(APPROACH), false);
  assert.equal(getUnchangedStops(run.dataDir, run.sessionId), 0);
});

test('starts the count of unchanged stops again at a stop that waits', async (t) => {
  const run = makeStopRun(t);
  const input = getStopInput(run, run.state.startedAt);
  const lastStop = join(run.dataDir, 'sessions', run.sessionId, 'autonomia', 'afk-stop.json');
  const ask = { kind: 'ask', items: ['F2'], question: 'Is F2 approved?', reason: 'r' } as const;

  writeFinish(run, FAILING);
  await getStopAnswer(input);
  await getStopAnswer(input);
  await getStopAnswer(input);
  appendRunRow(run.state.runDirectory, ask, run.state.startedAt);
  const waiting = await getStopAnswer(input);
  const counted = [getUnchangedStops(run.dataDir, run.sessionId), existsSync(lastStop)];

  appendRunRow(run.state.runDirectory, { kind: 'reply' }, run.state.startedAt);
  const after = await getStopAnswer(input);

  assert.deepEqual(
    [waiting.kind, counted, getReason(after).includes(APPROACH)],
    ['pass', [0, false], false],
  );
  assert.equal(getUnchangedStops(run.dataDir, run.sessionId), 0);
});

test('starts the count of unchanged stops again at a check that finds a wait', async (t) => {
  const run = makeStopRun(t);
  const input = getStopInput(run, run.state.startedAt);
  const lastStop = join(run.dataDir, 'sessions', run.sessionId, 'autonomia', 'afk-stop.json');
  const ask = { kind: 'ask', items: ['F2'], question: 'Is F2 approved?', reason: 'r' } as const;

  writeFinish(run, FAILING);
  await getStopAnswer(input);
  await getStopAnswer(input);
  await getStopAnswer(input);
  appendRunRow(run.state.runDirectory, ask, run.state.startedAt);
  writeFileSync(join(run.projectRoot, 'new.txt'), 'new\n');
  const waiting = await getStopAnswer(input);

  assert.deepEqual(
    [waiting.kind, getUnchangedStops(run.dataDir, run.sessionId), existsSync(lastStop)],
    ['pass', 0, false],
  );
});

test('gives a review item the launch limit line after its three reviews past it', async (t) => {
  const run = makeStopRun(t);
  const judge = `judge ${ run.state.runId } F1\n`;

  writeFinish(run, REVIEWED);
  writeLaunchLog(run.dataDir, run.sessionId, `+\n${ judge }${ judge }${ judge }`);
  const answer = await getStopAnswer(getStopInput(run, run.state.startedAt));

  assert.equal(getReason(answer).endsWith(`${ REVIEW_LIMIT }\n${ WORK }`), true);
});

test('gives no launch limit line to a review item with two reviews past it', async (t) => {
  const run = makeStopRun(t);
  const judge = `judge ${ run.state.runId } F1\n`;

  writeFinish(run, REVIEWED);
  const otherRun = 'judge 2026-01-01T00-00-00Z F1\n';

  writeLaunchLog(run.dataDir, run.sessionId, `${ judge }${ judge }${ otherRun }`);
  const answer = await getStopAnswer(getStopInput(run, run.state.startedAt));

  assert.equal(getReason(answer).includes(REVIEW_LIMIT), false);
});

function getReason(answer: Awaited<ReturnType<typeof getStopAnswer>>): string {
  assert.ok(answer.kind === 'block');

  return answer.reason;
}

function getUnchangedStops(dataDir: string, sessionId: string): number {
  const read = readRunState(dataDir, sessionId);

  assert.ok(read.kind === 'run');

  return read.state.unchangedStops;
}

function writeLaunchLog(dataDir: string, sessionId: string, text: string): void {
  mkdirSync(join(dataDir, 'launches'), { recursive: true });
  mkdirSync(join(dataDir, 'sessions', sessionId, 'orchestra'), { recursive: true });
  writeFileSync(join(dataDir, 'sessions', sessionId, 'orchestra', 'launches.log'), text);
}
