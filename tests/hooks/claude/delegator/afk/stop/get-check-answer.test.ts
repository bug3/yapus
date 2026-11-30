import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  getRunStatePath,
} from '../../../../../../hooks/claude/delegator/afk/state/get-run-state-path.ts';
import {
  readRunState,
} from '../../../../../../hooks/claude/delegator/afk/state/read-run-state.ts';
import {
  getStopAnswer,
} from '../../../../../../hooks/claude/delegator/afk/stop/get-stop-answer.ts';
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
const WORK = 'Nobody will answer a question: take your own recommendation, record it with '
  + '`record decide` and go on. A failed check is work to repair. Run the finish check of the '
  + 'run text as your next step, then repair what it shows.';
const APPROACH = '3 stops in a row changed neither the tree nor the finish results; record with '
  + '`record decide` the other approach you take now.';
const REVIEW_LIMIT = 'F1 has had three reviews past the launch limit: repair what the last '
  + 'REWORK names and judge it again within the launch limit, or record with `record revise` a '
  + 'command check that tests the same thing.';

test('blocks a failing item with its lines and the reminder that a failure is work', async (t) => {
  const run = makeStopRun(t);

  writeFinish(run, FAILING);
  const answer = await getStopAnswer(getStopInput(run, run.state.startedAt));

  assert.deepEqual(answer, {
    kind: 'block',
    reason: [
      'the afk run goes on: not every item of the finish list passes or is held.',
      'F1 pass',
      'F2 fail, exit 3',
      '    broken',
      '1 of 2 items pass or are held',
      WORK,
    ].join('\n'),
    detail: undefined,
  });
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
  });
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
  writeFileSync(join(dataDir, 'launches', `${ sessionId }.log`), text);
}
