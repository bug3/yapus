import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  parseStopInput,
} from '../../../../../../hooks/claude/delegator/afk/stop/parse-stop-input.ts';

test('reads a Stop with its mode and a running background subagent', () => {
  const stop = parseStopInput(JSON.stringify({
    session_id: 's1',
    hook_event_name: 'Stop',
    permission_mode: 'auto',
    background_tasks: [
      { id: 'b1', type: 'shell', status: 'running', description: 'sleep', command: 'sleep 1' },
      { id: 'a1', type: 'subagent', status: 'running', description: 'work' },
    ],
  }));

  assert.deepEqual(stop, {
    event: 'Stop',
    sessionId: 's1',
    permissionMode: 'auto',
    isSubagentRunning: true,
    isShellRunning: true,
    isWorkflowRunning: false,
  });
});

test('counts no running subagent for a shell task or a finished subagent', () => {
  const stop = parseStopInput(JSON.stringify({
    session_id: 's1',
    hook_event_name: 'StopFailure',
    background_tasks: [
      { id: 'b1', type: 'shell', status: 'running', description: 'sleep', command: 'sleep 1' },
      { id: 'a1', type: 'subagent', status: 'completed', description: 'work' },
    ],
  }));

  assert.deepEqual(stop, {
    event: 'StopFailure',
    sessionId: 's1',
    permissionMode: undefined,
    isSubagentRunning: false,
    isShellRunning: true,
    isWorkflowRunning: false,
  });
});

test('counts a running shell task and no completed one', () => {
  const stops = ['running', 'completed'].map((status) => parseStopInput(JSON.stringify({
    session_id: 's1',
    hook_event_name: 'Stop',
    background_tasks: [
      { id: 'b1', type: 'shell', status, description: 'sleep', command: 'sleep 1' },
    ],
  }))?.isShellRunning);

  assert.deepEqual(stops, [true, false]);
});

test('counts a running workflow and no completed one', () => {
  const stops = ['running', 'completed'].map((status) => parseStopInput(JSON.stringify({
    session_id: 's1',
    hook_event_name: 'Stop',
    stop_hook_active: false,
    background_tasks: [
      {
        id: 'wxjd0ubmq',
        type: 'workflow',
        status,
        description: 'Probe a running workflow',
        name: 'stop-probe',
      },
    ],
  }))?.isWorkflowRunning);

  assert.deepEqual(stops, [true, false]);
});

test('reads no stop from another event, an unsafe session id or text that is not JSON', () => {
  const inputs = [
    '{"session_id":"s1","hook_event_name":"SubagentStop"}',
    '{"session_id":"../s1","hook_event_name":"Stop"}',
    'Stop',
  ];
  const stops = inputs.map((input) => parseStopInput(input));

  assert.deepEqual(stops, [undefined, undefined, undefined]);
});
