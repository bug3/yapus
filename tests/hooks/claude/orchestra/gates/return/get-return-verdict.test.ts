import assert from 'node:assert/strict';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import {
  getReturnVerdict,
} from '../../../../../../hooks/claude/orchestra/gates/return/get-return-verdict.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';

const FIELDS = { session_id: 's1', agent_type: 'orchestra:reader' };
const SHORT = JSON.stringify({ ...FIELDS, last_assistant_message: 'a'.repeat(12000) });
const LONG_FIELDS = { ...FIELDS, last_assistant_message: 'a'.repeat(12001) };
const LONG = JSON.stringify(LONG_FIELDS);
const RUNNER = { ...FIELDS, agent_type: 'orchestra:runner', last_assistant_message: 'STARTED' };
const COMMAND = 'sleep 25; echo finished > done.txt';
const WAIT = `\`${ COMMAND }\` still runs in the background; wait until it has ended, do not `
  + 'start it again, then return the report of every command';

test('passes a return at the cap and logs it', (t) => {
  const dataDir = makeTempDir(t);

  assert.deepEqual(getReturnVerdict({ stdinText: SHORT, dataDir, time: 't' }), { kind: 'pass' });
  assert.match(
    readFileSync(join(dataDir, 'global', 'orchestra', 'agents.jsonl'), 'utf8'),
    /"hook":"return".*"allowed":true/,
  );
});

test('logs the agent id, the first words of the first two lines and the length', (t) => {
  const dataDir = makeTempDir(t);
  const message = 'DONE\n\nREWORK 2 defects\n';
  const stop = JSON.stringify({ ...FIELDS, agent_id: 'a1', last_assistant_message: message });

  getReturnVerdict({ stdinText: stop, dataDir, time: 't' });

  assert.match(
    readFileSync(join(dataDir, 'global', 'orchestra', 'agents.jsonl'), 'utf8'),
    /"agentId":"a1","status":"DONE","verdict":"REWORK","length":23/,
  );
});

test('logs no verdict for a return of one line', (t) => {
  const dataDir = makeTempDir(t);

  getReturnVerdict({ stdinText: SHORT, dataDir, time: 't' });

  assert.doesNotMatch(
    readFileSync(join(dataDir, 'global', 'orchestra', 'agents.jsonl'), 'utf8'),
    /verdict/,
  );
});

test('logs the totals of the transcript the payload names', (t) => {
  const dataDir = makeTempDir(t);
  const transcriptPath = join(dataDir, 'agent.jsonl');
  const first = {
    type: 'assistant',
    timestamp: '2026-01-01T00:00:00.000Z',
    message: {
      id: 'm1',
      model: 'model-a',
      usage: {
        input_tokens: 1,
        output_tokens: 2,
        cache_creation_input_tokens: 3,
        cache_read_input_tokens: 4,
      },
      content: [{ type: 'tool_use', id: 't1' }],
    },
  };
  const second = {
    type: 'assistant',
    timestamp: '2026-01-01T00:00:01.500Z',
    message: {
      id: 'm2',
      model: 'model-b',
      usage: {
        input_tokens: 1,
        output_tokens: 1,
        cache_creation_input_tokens: 1,
        cache_read_input_tokens: 1,
      },
      content: [{ type: 'text', text: 'done' }],
    },
  };

  writeFileSync(transcriptPath, `${ JSON.stringify(first) }\n${ JSON.stringify(second) }\n`);
  const stop = JSON.stringify({
    ...FIELDS,
    last_assistant_message: 'DONE',
    agent_transcript_path: transcriptPath,
  });

  getReturnVerdict({ stdinText: stop, dataDir, time: 't' });

  assert.match(
    readFileSync(join(dataDir, 'global', 'orchestra', 'agents.jsonl'), 'utf8'),
    /"turns":2,"toolUses":1,"tokens":4,"durationMs":1500,"model":"model-b"/,
  );
});

test('logs no totals when the payload names no transcript', (t) => {
  const dataDir = makeTempDir(t);

  getReturnVerdict({ stdinText: SHORT, dataDir, time: 't' });

  assert.doesNotMatch(
    readFileSync(join(dataDir, 'global', 'orchestra', 'agents.jsonl'), 'utf8'),
    /turns/,
  );
});

test('passes and logs no totals when the named transcript does not exist', (t) => {
  const dataDir = makeTempDir(t);
  const stop = JSON.stringify({
    ...FIELDS,
    last_assistant_message: 'DONE',
    agent_transcript_path: join(dataDir, 'missing.jsonl'),
  });

  assert.deepEqual(getReturnVerdict({ stdinText: stop, dataDir, time: 't' }), { kind: 'pass' });
  assert.doesNotMatch(
    readFileSync(join(dataDir, 'global', 'orchestra', 'agents.jsonl'), 'utf8'),
    /"turns"/,
  );
});

test('sends back a first return over the cap and says why', (t) => {
  const dataDir = makeTempDir(t);

  assert.deepEqual(getReturnVerdict({ stdinText: LONG, dataDir, time: 't' }), {
    kind: 'shorten',
    detail: 'the return has 12001 characters, over the cap of 12000; return the most useful '
      + 'part, say what was cut and name the follow-up questions',
  });
  assert.match(
    readFileSync(join(dataDir, 'global', 'orchestra', 'agents.jsonl'), 'utf8'),
    /"allowed":false/,
  );
});

test('passes a second return over the cap and logs its length', (t) => {
  const dataDir = makeTempDir(t);
  const retry = JSON.stringify({ ...LONG_FIELDS, stop_hook_active: true });

  assert.deepEqual(getReturnVerdict({ stdinText: retry, dataDir, time: 't' }), { kind: 'pass' });
  assert.match(
    readFileSync(join(dataDir, 'global', 'orchestra', 'agents.jsonl'), 'utf8'),
    /"reason":"12001 characters"/,
  );
});

test('sends back a runner whose own command still runs and says why in the log', (t) => {
  const { dataDir, stop } = makeRunning(t);

  assert.deepEqual(getReturnVerdict({ stdinText: stop(RUNNER), dataDir, time: 't' }), {
    kind: 'repeat',
    detail: WAIT,
  });
  assert.match(
    readFileSync(join(dataDir, 'global', 'orchestra', 'agents.jsonl'), 'utf8'),
    /"allowed":false,"reason":"return while a command still runs"/,
  );
});

test('names the cap too when the return of such a runner is over it', (t) => {
  const { dataDir, stop } = makeRunning(t);
  const long = stop({ ...RUNNER, last_assistant_message: 'a'.repeat(12001) });

  assert.deepEqual(getReturnVerdict({ stdinText: long, dataDir, time: 't' }), {
    kind: 'repeat',
    detail: `${ WAIT }; the return has 12001 characters, over the cap of 12000; return the most `
      + 'useful part, say what was cut and name the follow-up questions',
  });
});

test('passes the second stop of a runner whose own command still runs', (t) => {
  const { dataDir, stop } = makeRunning(t);
  const retry = stop({ ...RUNNER, stop_hook_active: true });

  assert.deepEqual(getReturnVerdict({ stdinText: retry, dataDir, time: 't' }), { kind: 'pass' });
});

test('passes a runner beside a command that another agent started', (t) => {
  const { dataDir, stop } = makeRunning(t);
  const foreign = { id: 'b2cd1zqiw', type: 'shell', status: 'running', command: 'sleep 60' };
  const beside = stop({ ...RUNNER, background_tasks: [foreign] });

  assert.deepEqual(getReturnVerdict({ stdinText: beside, dataDir, time: 't' }), { kind: 'pass' });
});

test('passes another agent whose own command still runs', (t) => {
  const { dataDir, stop } = makeRunning(t);
  const reader = stop({ ...RUNNER, agent_type: 'orchestra:reader' });

  assert.deepEqual(getReturnVerdict({ stdinText: reader, dataDir, time: 't' }), { kind: 'pass' });
});

// A log written to an empty directory name would throw, so passing is the
// proof that none was tried.
test('judges without a log when the plugin data directory is empty', () => {
  const verdict = getReturnVerdict({ stdinText: SHORT, dataDir: '', time: 't' });

  assert.deepEqual(verdict, { kind: 'pass' });
});

test('passes the return of a workflow agent over the cap and logs nothing', (t) => {
  const dataDir = makeTempDir(t);
  const stop = JSON.stringify({
    ...LONG_FIELDS,
    agent_transcript_path: join(dataDir, 'agent-a1.jsonl'),
  });

  writeFileSync(join(dataDir, 'agent-a1.meta.json'), '{"inWorkflowRun":true}');

  assert.deepEqual(getReturnVerdict({ stdinText: stop, dataDir, time: 't' }), { kind: 'pass' });
  assert.deepEqual(readdirSync(dataDir), ['agent-a1.meta.json']);
});

test('blocks a stop without its message and logs nothing', (t) => {
  const dataDir = makeTempDir(t);

  assert.deepEqual(getReturnVerdict({ stdinText: JSON.stringify(FIELDS), dataDir, time: 't' }), {
    kind: 'shorten',
    detail: 'agent_type, last_assistant_message or stop_hook_active is missing; '
      + 'the stop is blocked',
  });
  assert.deepEqual(readdirSync(dataDir), []);
});

test('blocks a stop it cannot read', () => {
  assert.deepEqual(getReturnVerdict({ stdinText: '{', dataDir: undefined, time: 't' }), {
    kind: 'shorten',
    detail: 'stdin is not JSON; the stop is blocked',
  });
});

// A stop of an agent whose transcript names the one running shell as its own.
function makeRunning(t: TestContext) {
  const dataDir = makeTempDir(t);
  const transcriptPath = join(dataDir, 'agent.jsonl');
  const call = { type: 'tool_use', id: 'toolu_1', name: 'Bash' };
  const result = {
    type: 'tool_result', tool_use_id: 'toolu_1',
    content: 'Command running in background with ID: bx3ne6db8. Output is being written to: /x',
  };
  const lines = [
    { type: 'assistant', message: { content: [call] } },
    { type: 'user', message: { content: [result] } },
  ];

  writeFileSync(transcriptPath, lines.map((line) => JSON.stringify(line)).join('\n'));

  return {
    dataDir,
    stop: (fields: object) => JSON.stringify({
      agent_transcript_path: transcriptPath,
      background_tasks: [{ id: 'bx3ne6db8', type: 'shell', status: 'running', command: COMMAND }],
      ...fields,
    }),
  };
}
