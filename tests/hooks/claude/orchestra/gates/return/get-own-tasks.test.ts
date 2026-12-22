import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import {
  getOwnTasks,
} from '../../../../../../hooks/claude/orchestra/gates/return/get-own-tasks.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';

// Shortened from what Claude Code 2.1.354 and 2.1.355 recorded; the ids and the
// start of each line that names one are as they stood.
const STARTED = { id: 'bobozm3ph', command: 'sleep 40' };
const MOVED = { id: 'b9mrg1tiw', command: 'date -u; sleep 250; date -u\necho "EXIT=$?"' };
const STARTED_RESULT = 'Command running in background with ID: bobozm3ph. Output is being written '
  + 'to: /tmp/tasks/bobozm3ph.output. You will be notified when it completes.';
const MOVED_RESULT = 'Mon Dec 21 23:45:09 UTC 2026\nCommand was moved to the background '
  + '(ID: b9mrg1tiw) after running for 180s. Output is being written to: '
  + '/tmp/tasks/b9mrg1tiw.output.';
const TIMED_OUT_RESULT = 'scan of 41 shelves started\nCommand did not complete within its 120s '
  + 'timeout and was moved to the background (ID: b9mrg1tiw). Output is being written to: '
  + '/tmp/tasks/b9mrg1tiw.output.';

test('finds a command the subagent started in the background', (t) => {
  const path = writeTranscript(t, [makeCall('Bash'), makeResult(STARTED_RESULT)]);

  assert.deepEqual(getOwnTasks([STARTED], path), [STARTED]);
});

test('finds a command that was moved to the background after it had printed', (t) => {
  const path = writeTranscript(t, [makeCall('Bash'), makeResult(MOVED_RESULT)]);

  assert.deepEqual(getOwnTasks([MOVED], path), [MOVED]);
});

test('finds a command that was moved to the background at the time limit of the tool', (t) => {
  const path = writeTranscript(t, [makeCall('Bash'), makeResult(TIMED_OUT_RESULT)]);

  assert.deepEqual(getOwnTasks([MOVED], path), [MOVED]);
});

test('leaves out a command that passed a time limit its call had set', (t) => {
  const call = makeCall('Bash', { command: MOVED.command, timeout: 120000 });
  const path = writeTranscript(t, [call, makeResult(TIMED_OUT_RESULT)]);

  assert.deepEqual(getOwnTasks([MOVED], path), []);
});

test('leaves out a command that another agent of the session started', (t) => {
  const path = writeTranscript(t, [makeCall('Bash'), makeResult('hello')]);

  assert.deepEqual(getOwnTasks([STARTED], path), []);
});

test('leaves out an id that a command printed while no task of that id runs', (t) => {
  const path = writeTranscript(t, [makeCall('Bash'), makeResult(STARTED_RESULT)]);

  assert.deepEqual(getOwnTasks([MOVED], path), []);
});

test('leaves out an id named inside a line', (t) => {
  const path = writeTranscript(t, [makeCall('Bash'), makeResult(`log: ${ STARTED_RESULT }`)]);

  assert.deepEqual(getOwnTasks([STARTED], path), []);
});

test('leaves out an id that the result of another tool names', (t) => {
  const path = writeTranscript(t, [makeCall('Read'), makeResult(STARTED_RESULT)]);

  assert.deepEqual(getOwnTasks([STARTED], path), []);
});

test('finds none without a transcript it can read', (t) => {
  const missing = join(makeTempDir(t), 'missing.jsonl');

  assert.deepEqual(
    [getOwnTasks([STARTED], undefined), getOwnTasks([STARTED], missing)],
    [[], []],
  );
});

function makeCall(name: string, input: object = {}): object {
  return {
    type: 'assistant',
    message: { content: [{ type: 'tool_use', id: 'toolu_1', name, input }] },
  };
}

function makeResult(content: string): object {
  return {
    type: 'user',
    message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content }] },
  };
}

function writeTranscript(t: TestContext, lines: readonly object[]): string {
  const path = join(makeTempDir(t), 'agent-a1.jsonl');

  writeFileSync(path, lines.map((line) => JSON.stringify(line)).join('\n'));

  return path;
}
