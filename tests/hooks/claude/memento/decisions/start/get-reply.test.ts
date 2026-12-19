import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getReply } from '../../../../../../hooks/claude/memento/decisions/start/get-reply.ts';

const OUTPUT = JSON.stringify({
  hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: 'the start text' },
});
const WRITE_FAILURE = 'cannot write /data/sessions/s1/memento/record.json: EACCES';
const SYSTEM_MESSAGE = `yapus memento decisions start: ${ WRITE_FAILURE }`;

test('gives silence for silence with no failed write', () => {
  assert.deepEqual(getReply({ kind: 'silence' }, undefined), { kind: 'silence' });
});

test('gives the failed write alone as a system message for silence', () => {
  assert.deepEqual(getReply({ kind: 'silence' }, WRITE_FAILURE), {
    kind: 'stdout',
    line: JSON.stringify({ systemMessage: SYSTEM_MESSAGE }),
  });
});

test('gives the output as it is with no failed write', () => {
  assert.deepEqual(
    getReply({ kind: 'output', json: OUTPUT }, undefined),
    { kind: 'stdout', line: OUTPUT },
  );
});

test('gives the output with the failed write as its system message', () => {
  assert.deepEqual(getReply({ kind: 'output', json: OUTPUT }, WRITE_FAILURE), {
    kind: 'stdout',
    line: JSON.stringify({
      hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: 'the start text' },
      systemMessage: SYSTEM_MESSAGE,
    }),
  });
});

test('gives the failure as one line on stderr with no failed write', () => {
  assert.deepEqual(getReply({ kind: 'failure', detail: 'stdin is not JSON' }, undefined), {
    kind: 'stderr',
    line: 'yapus memento decisions start: stdin is not JSON',
  });
});

test('joins the failed write first to the failure\'s line on stderr', () => {
  assert.deepEqual(getReply({ kind: 'failure', detail: 'stdin is not JSON' }, WRITE_FAILURE), {
    kind: 'stderr',
    line: `${ SYSTEM_MESSAGE }; stdin is not JSON`,
  });
});
