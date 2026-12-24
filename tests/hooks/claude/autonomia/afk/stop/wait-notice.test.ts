import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  appendRunRow,
  type NewRow,
} from '../../../../../../hooks/claude/autonomia/afk/record/append-run-row.ts';
import {
  writeWait,
} from '../../../../../../hooks/claude/autonomia/afk/stop/active/write-wait.ts';
import {
  getStopAnswer,
} from '../../../../../../hooks/claude/autonomia/afk/stop/get-stop-answer.ts';
import { readWait } from '../../../../../../hooks/shared/afk/read-wait.ts';
import { spawnWithInput } from '../../../../../../hooks/shared/spawn/spawn-with-input.ts';
import { writeFinish } from '../finish/write-finish.ts';
import { getStopInput, makeStopRun } from './make-stop-run.ts';

const RUN_SH = join(import.meta.dirname, '../../../../../../hooks/run.sh');
const STOPPED_AT = '2026-12-24T21:06:15.000Z';
const LATER = '2026-12-24T21:40:00.000Z';
const DEADLINE = '2026-12-25T21:00:00.000Z';
const LIST = {
  items: ['true', 'false', 'false', 'false'].map((command, index) => ({
    id: `F${ String(index + 1) }`, text: command,
    check: { kind: 'command', command, limitSeconds: 60 },
  })),
  fences: [],
};

process.env.TZ = 'UTC';

function ask(items: readonly string[], question: string): NewRow {
  return { kind: 'ask', items, question, reason: 'only the person can' };
}

test('shows since when the run waits, its counts and the last question on each item',
  async (t) => {
    const run = makeStopRun(t, { state: { startedAt: STOPPED_AT, deadline: DEADLINE } });
    const { runDirectory } = run.state;

    writeFinish(run, LIST);
    appendRunRow(runDirectory, ask(['F1', 'F2', 'F3'], 'Which\n  name?'), STOPPED_AT);
    appendRunRow(runDirectory, ask(['F3', 'F4'], 'May I push?'), STOPPED_AT);
    const first = await getStopAnswer(getStopInput(run, STOPPED_AT));
    const second = await getStopAnswer(getStopInput(run, LATER));
    const notice = 'AFK is waiting for you since 21:06. 1 of 4 checks pass.\n'
    + 'F2: Which name?\nF3, F4: May I push?\n'
    + 'Type an answer to go on, or /afk off to end the run.';

    assert.deepEqual([first, second], [
      { kind: 'pass', detail: undefined, notice }, { kind: 'pass', detail: undefined, notice },
    ]);
    assert.partialDeepStrictEqual(readWait(runDirectory),
      { since: STOPPED_AT, passed: 1, total: 4 });

    appendRunRow(runDirectory, { kind: 'reply' }, LATER);
    assert.equal(readWait(runDirectory), undefined);
  });

test('writes a damaged wait file anew and shows the wait', async (t) => {
  const run = makeStopRun(t, { state: { startedAt: STOPPED_AT, deadline: DEADLINE } });
  const path = join(run.state.runDirectory, 'waiting.json');

  writeFinish(run, LIST);
  appendRunRow(run.state.runDirectory, ask(['F2', 'F3', 'F4'], 'Which?'), STOPPED_AT);
  writeFileSync(path, '{"since":');
  const answer = await getStopAnswer(getStopInput(run, STOPPED_AT));

  assert.ok(answer.kind === 'pass');
  assert.match(answer.notice ?? '', /^AFK is waiting for you since 21:06\. /u);
  assert.equal(readWait(run.state.runDirectory)?.since, STOPPED_AT);
});

test('lets the stop pass with no notice when the wait cannot be read', async (t) => {
  const run = makeStopRun(t, { state: { startedAt: STOPPED_AT, deadline: DEADLINE } });

  writeFinish(run, LIST);
  appendRunRow(run.state.runDirectory, ask(['F2', 'F3', 'F4'], 'Which?'), STOPPED_AT);
  mkdirSync(join(run.state.runDirectory, 'waiting.json'));

  assert.deepEqual(await getStopAnswer(getStopInput(run, STOPPED_AT)),
    { kind: 'pass', detail: undefined, notice: undefined });
});

test('gives no notice and no failure when the wait cannot be written', (t) => {
  const run = makeStopRun(t);
  const { runDirectory } = run.state;

  writeFinish(run, LIST);
  writeFileSync(join(runDirectory, 'finish-results.json'), JSON.stringify({
    checkedAt: STOPPED_AT, lastRow: 1, stamp: 'tree', items: [{ id: 'F1', outcome: 'asked' }],
  }));
  assert.match(writeWait(runDirectory, STOPPED_AT) ?? '', /^AFK is waiting/u);
  rmSync(join(runDirectory, 'waiting.json'));
  chmodSync(runDirectory, 0o500);
  const notice = writeWait(runDirectory, STOPPED_AT);

  // Before the directory is removed.
  chmodSync(runDirectory, 0o700);
  assert.equal(notice, undefined);
  assert.equal(existsSync(join(runDirectory, 'waiting.json')), false);
});

test('prints the notice of a wait alone as systemMessage at exit 0', (t) => {
  const run = makeStopRun(t);

  writeFinish(run, LIST);
  appendRunRow(run.state.runDirectory, ask(['F2', 'F3', 'F4'], 'Which?'), run.state.startedAt);
  const { status, stdout } = spawnWithInput('bash', [RUN_SH, 'claude/autonomia/afk/stop'], {
    input: JSON.stringify({ session_id: run.sessionId, hook_event_name: 'Stop' }),
    env: run.env, encoding: 'utf8', timeout: 20000,
  });

  assert.equal(status, 0);
  assert.match(stdout, /^\{"systemMessage":"AFK is waiting for you since [^"]*"\}\n$/u);
});
