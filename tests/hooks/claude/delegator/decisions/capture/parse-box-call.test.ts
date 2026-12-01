import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  parseBoxCall,
} from '../../../../../../hooks/claude/delegator/decisions/capture/parse-box-call.ts';
import { isRecord } from '../../../../../../hooks/shared/is-record.ts';
import {
  CHAT_RESULT,
  COLOR,
  makeBoxInput,
  makeToolInput,
  MULTI_SELECT,
  QUESTIONS,
  RECOMMENDED,
  REFUSED_RESULT,
  SESSION_ID,
  SIZES,
} from './make-box-input.ts';

// A box's call as the tool input holds it before an answer.
const UNANSWERED = { questions: QUESTIONS, annotations: {} };
const BROKEN_SECOND = /^tool_response\.questions\[1\] is not a question /u;

test('reads the session, each question and its answer from the recorded input', () => {
  assert.deepEqual(parseBoxCall(makeBoxInput(MULTI_SELECT)), {
    kind: 'call',
    call: {
      sessionId: SESSION_ID,
      answered: [
        { box: QUESTIONS[0], answer: 'Red (Recommended)' },
        { box: QUESTIONS[1], answer: 'Small, Large' },
      ],
    },
  });
});

test('reads the notes of a question from the annotations', () => {
  const parsed = parseBoxCall(makeBoxInput(RECOMMENDED, {
    [COLOR]: { notes: 'Red is taken', preview: 'x' },
    [SIZES]: { notes: ' ', preview: 'y' },
  }));

  assert.ok(parsed.kind === 'call');
  assert.deepEqual(parsed.call.answered.map(({ notes }) => notes), ['Red is taken', undefined]);
});

test('reads a box whose answers name no question with text as no answer', () => {
  assert.deepEqual(parseBoxCall(makeBoxInput({ [SIZES]: '', other: 'Blue' })), {
    kind: 'no-answer',
  });
});

test('reads only the questions the answers name', () => {
  const parsed = parseBoxCall(makeBoxInput({ [SIZES]: 'Small' }));

  assert.ok(parsed.kind === 'call');
  assert.deepEqual(parsed.call.answered.map(({ box }) => box.question), [SIZES]);
});

test('reads a "Chat about this" result as no answer', () => {
  assert.deepEqual(parseBoxCall(makeToolInput(UNANSWERED, CHAT_RESULT)), { kind: 'no-answer' });
});

test('reads a refused box as no answer', () => {
  assert.deepEqual(parseBoxCall(makeToolInput(UNANSWERED, REFUSED_RESULT)), {
    kind: 'no-answer',
  });
});

test('reads a response with no answers as no answer', () => {
  assert.deepEqual(parseBoxCall(makeToolInput(UNANSWERED, UNANSWERED)), { kind: 'no-answer' });
  assert.deepEqual(parseBoxCall(makeBoxInput({})), { kind: 'no-answer' });
});

test('reads a call of another tool as no answer', () => {
  const input = readInput(makeBoxInput(RECOMMENDED));
  const stdinText = JSON.stringify({ ...input, tool_name: 'Write' });

  assert.deepEqual(parseBoxCall(stdinText), { kind: 'no-answer' });
});

test('fails on stdin it cannot read', () => {
  assert.deepEqual(parseBoxCall('{'), { kind: 'failure', reason: 'stdin is not JSON' });
  assert.deepEqual(parseBoxCall('[]'), { kind: 'failure', reason: 'stdin is not a JSON object' });
});

test('fails on a session id that is not letters, digits and hyphens', () => {
  const input = readInput(makeBoxInput(RECOMMENDED));
  const stdinText = JSON.stringify({ ...input, session_id: '../x' });

  assert.deepEqual(parseBoxCall(stdinText), {
    kind: 'failure',
    reason: 'session_id is not letters, digits and hyphens',
  });
});

test('fails on questions that are no list', () => {
  const response = { ...UNANSWERED, questions: 'x', answers: RECOMMENDED };

  assert.deepEqual(parseBoxCall(makeToolInput(UNANSWERED, response)), {
    kind: 'failure',
    reason: 'tool_response.questions is not a list',
  });
});

test('fails on a question with no multiSelect flag', () => {
  assert.match(readReason({ ...QUESTIONS[1], multiSelect: 'yes' }), BROKEN_SECOND);
});

test('fails on a question with no header', () => {
  assert.match(readReason({ ...QUESTIONS[1], header: undefined }), BROKEN_SECOND);
});

test('fails on an option with no description', () => {
  assert.match(readReason({ ...QUESTIONS[1], options: [{ label: 'Small' }] }), BROKEN_SECOND);
});

test('fails on a question that is no object', () => {
  assert.match(readReason('Which sizes?'), BROKEN_SECOND);
});

// The failure reason for a box whose second question is the one given.
function readReason(broken: unknown): string {
  const parsed = parseBoxCall(makeBoxInput(RECOMMENDED, {}, [QUESTIONS[0], broken]));

  assert.ok(parsed.kind === 'failure');

  return parsed.reason;
}

function readInput(stdinText: string): Readonly<Record<string, unknown>> {
  const input: unknown = JSON.parse(stdinText);

  assert.ok(isRecord(input));

  return input;
}
