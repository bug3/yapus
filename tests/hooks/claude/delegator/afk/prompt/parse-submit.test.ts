import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  parseSubmit,
} from '../../../../../../hooks/claude/delegator/afk/prompt/parse-submit.ts';

test('reads the session, the prompt and the permission mode', () => {
  const payload = { session_id: 's1', prompt: '/afk x', permission_mode: 'auto' };
  const stdinText = JSON.stringify(payload);

  assert.deepEqual(parseSubmit(stdinText), {
    kind: 'submit',
    submit: { sessionId: 's1', prompt: '/afk x', permissionMode: 'auto' },
  });
});

test('reads a payload with no permission mode as one that names none', () => {
  assert.deepEqual(parseSubmit(JSON.stringify({ session_id: 's1', prompt: '/afk' })), {
    kind: 'submit',
    submit: { sessionId: 's1', prompt: '/afk', permissionMode: undefined },
  });
});

test('reads the cwd the payload names', () => {
  const stdinText = JSON.stringify({ session_id: 's1', prompt: '/afk', cwd: '/work/app/wt' });

  assert.deepEqual(parseSubmit(stdinText), {
    kind: 'submit',
    submit: { sessionId: 's1', prompt: '/afk', permissionMode: undefined, cwd: '/work/app/wt' },
  });
});

test('leaves out a cwd that is not a string', () => {
  const stdinText = JSON.stringify({ session_id: 's1', prompt: '/afk', cwd: 3 });

  assert.deepEqual(parseSubmit(stdinText), {
    kind: 'submit',
    submit: { sessionId: 's1', prompt: '/afk', permissionMode: undefined },
  });
});

test('fails on a session id that is not safe as a file name', () => {
  assert.deepEqual(parseSubmit(JSON.stringify({ session_id: '../x', prompt: '/afk' })), {
    kind: 'failure',
    reason: 'session_id is not letters, digits and hyphens',
  });
});

test('fails on a permission mode that is not a string', () => {
  const stdinText = JSON.stringify({ session_id: 's1', prompt: '/afk', permission_mode: 3 });

  assert.deepEqual(parseSubmit(stdinText), {
    kind: 'failure',
    reason: 'permission_mode is not a string',
  });
});

test('fails on stdin that is not a JSON object', () => {
  assert.deepEqual(
    [parseSubmit('{'), parseSubmit('[]')],
    [
      { kind: 'failure', reason: 'stdin is not JSON' },
      { kind: 'failure', reason: 'stdin is not a JSON object' },
    ],
  );
});
