import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { getVerdict } from '../../../../../../hooks/claude/orchestra/gates/launch/get-verdict.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';
import { makeAfkRun } from '../../../shared/afk/helpers/make-afk-run.ts';

const NO_STATE = 'no state directory: CLAUDE_PLUGIN_DATA or HOME is not set';
const FIX = 'set HOME, or reinstall the plugin';

const FIELDS = {
  session_id: 's1',
  tool_name: 'Agent',
  tool_input: { subagent_type: 'orchestra:reader', description: '[deep] Find x' },
};
const CALL = JSON.stringify(FIELDS);

test('allows a roster launch, counts it and logs it', (t) => {
  const dataDir = makeTempDir(t);

  assert.deepEqual(getVerdict({ stdinText: CALL, dataDir, time: 't' }), { kind: 'allow' });
  assert.equal(
    readFileSync(join(dataDir, 'sessions', 's1', 'orchestra', 'launches.log'), 'utf8'),
    '+\n',
  );
  assert.match(
    readFileSync(join(dataDir, 'global', 'orchestra', 'agents.jsonl'), 'utf8'),
    /"allowed":true/,
  );
});

test('allows an off-roster launch, counts it and logs it', (t) => {
  const dataDir = makeTempDir(t);
  const call = JSON.stringify({
    ...FIELDS, tool_input: { ...FIELDS.tool_input, subagent_type: 'claude-code-guide' },
  });

  assert.deepEqual(getVerdict({ stdinText: call, dataDir, time: 't' }), { kind: 'allow' });
  assert.equal(
    readFileSync(join(dataDir, 'sessions', 's1', 'orchestra', 'launches.log'), 'utf8'),
    '+\n',
  );
  assert.match(
    readFileSync(join(dataDir, 'global', 'orchestra', 'agents.jsonl'), 'utf8'),
    /"allowed":true/,
  );
});

test('denies a general-purpose launch and logs it', (t) => {
  const dataDir = makeTempDir(t);
  const call = JSON.stringify({
    ...FIELDS, tool_input: { ...FIELDS.tool_input, subagent_type: 'general-purpose' },
  });

  assert.equal(getVerdict({ stdinText: call, dataDir, time: 't' }).kind, 'deny');
  assert.match(
    readFileSync(join(dataDir, 'global', 'orchestra', 'agents.jsonl'), 'utf8'),
    /"allowed":false/,
  );
});

test('logs the description and the keys the payload carries, and no absent key', (t) => {
  const dataDir = makeTempDir(t);
  const call = JSON.stringify({ ...FIELDS, tool_use_id: 'toolu_1', effort: { level: 'high' } });

  getVerdict({ stdinText: call, dataDir, time: 't' });

  const line = readFileSync(join(dataDir, 'global', 'orchestra', 'agents.jsonl'), 'utf8');

  assert.match(line, /"description":"\[deep\] Find x","toolUseId":"toolu_1","effort":"high"/);
  assert.doesNotMatch(line, /promptId|model/);
});

test('denies a nested launch, logs why and leaves the budget alone', (t) => {
  const dataDir = makeTempDir(t);
  const nested = JSON.stringify({ ...FIELDS, agent_id: 'a1' });

  assert.deepEqual(getVerdict({ stdinText: nested, dataDir, time: 't' }), {
    kind: 'deny',
    detail: 'a subagent launches no subagent; return the work to your launcher',
  });
  assert.equal(existsSync(join(dataDir, 'launches')), false);
  assert.match(
    readFileSync(join(dataDir, 'global', 'orchestra', 'agents.jsonl'), 'utf8'),
    /"allowed":false/,
  );
});

test('logs the caller id of a refused nested launch', (t) => {
  const dataDir = makeTempDir(t);

  getVerdict({ stdinText: JSON.stringify({ ...FIELDS, agent_id: 'a1' }), dataDir, time: 't' });

  assert.match(
    readFileSync(join(dataDir, 'global', 'orchestra', 'agents.jsonl'), 'utf8'),
    /"allowed":false.*"callerId":"a1"/,
  );
});

test('logs the caller id of an allowed nested launch', (t) => {
  const dataDir = makeTempDir(t);

  mkdirSync(join(dataDir, 'global', 'orchestra'), { recursive: true });
  writeFileSync(join(dataDir, 'global', 'orchestra', 'mode'), 'off');
  getVerdict({ stdinText: JSON.stringify({ ...FIELDS, agent_id: 'a1' }), dataDir, time: 't' });

  assert.match(
    readFileSync(join(dataDir, 'global', 'orchestra', 'agents.jsonl'), 'utf8'),
    /"allowed":true.*"callerId":"a1"/,
  );
});

test('logs a launch by the main agent without a caller id', (t) => {
  const dataDir = makeTempDir(t);

  getVerdict({ stdinText: CALL, dataDir, time: 't' });

  assert.equal(
    readFileSync(join(dataDir, 'global', 'orchestra', 'agents.jsonl'), 'utf8'),
    '{"time":"t","hook":"launch","sessionId":"s1","subject":"orchestra:reader","allowed":true,'
      + '"reason":"","description":"[deep] Find x"}\n',
  );
});

test('in a run at its limit allows the review of an item and denies another launch', (t) => {
  const { dataDir, sessionId, state } = makeAfkRun(t);
  const finishList = {
    items: [{ id: 'F1', text: 'one', check: { kind: 'review', paths: ['src/**'] } }],
    fences: [],
  };
  const judge = JSON.stringify({
    session_id: sessionId,
    tool_name: 'Agent',
    tool_input: { subagent_type: 'orchestra:diff-reviewer', description: '[standard] judge F1' },
  });

  mkdirSync(join(dataDir, 'global', 'orchestra'), { recursive: true });
  writeFileSync(join(dataDir, 'global', 'orchestra', 'launch-limit'), '0');
  writeFileSync(join(state.runDirectory, 'finish.json'), JSON.stringify(finishList));

  assert.deepEqual(getVerdict({ stdinText: judge, dataDir, time: 't' }), { kind: 'allow' });
  const other = JSON.stringify({ ...FIELDS, session_id: sessionId });

  assert.deepEqual(
    getVerdict({ stdinText: other, dataDir, time: 't' }),
    {
      kind: 'deny',
      detail: "the run's launch limit is used up; go on in this session without new subagents",
    },
  );
});

test('denies when the plugin data directory is unset or empty', () => {
  const verdicts = [
    getVerdict({ stdinText: CALL, dataDir: undefined, time: 't' }),
    getVerdict({ stdinText: CALL, dataDir: '', time: 't' }),
  ];
  const denial = { kind: 'deny', detail: `${ NO_STATE }; ${ FIX }` };

  assert.deepEqual(verdicts, [denial, denial]);
});

test('denies stdin it cannot read, without a log line', (t) => {
  const dataDir = makeTempDir(t);

  assert.deepEqual(getVerdict({ stdinText: '{', dataDir, time: 't' }), {
    kind: 'deny',
    detail: 'stdin is not JSON; the launch is blocked',
  });
  assert.equal(existsSync(join(dataDir, 'global', 'orchestra', 'agents.jsonl')), false);
});

test('allows in off a launch every rule would refuse, records it and counts nothing', (t) => {
  const dataDir = makeTempDir(t);
  const launches = [
    { ...FIELDS, tool_input: { subagent_type: 'Explore', description: 'Find x' } },
    { ...FIELDS, agent_id: 'a1' },
    { ...FIELDS, tool_input: { ...FIELDS.tool_input, description: 'Find x' } },
    { ...FIELDS, tool_input: { ...FIELDS.tool_input, description: '[quick] Find x' } },
  ];

  mkdirSync(join(dataDir, 'global', 'orchestra'), { recursive: true });
  writeFileSync(join(dataDir, 'global', 'orchestra', 'mode'), 'off\n');

  const verdicts = launches.map((launch) => (
    getVerdict({ stdinText: JSON.stringify(launch), dataDir, time: 't' })
  ));
  const log = readFileSync(join(dataDir, 'global', 'orchestra', 'agents.jsonl'), 'utf8');

  assert.deepEqual(verdicts, launches.map(() => ({ kind: 'allow' })));
  assert.equal(log.trim().split('\n').length, 4);
  assert.match(log, /"hook":"launch"/);
  assert.doesNotMatch(log, /"allowed":false/);
  assert.equal(existsSync(join(dataDir, 'launches')), false);
});

test('allows in off a session already at its limit and leaves its log alone', (t) => {
  const dataDir = makeTempDir(t);

  mkdirSync(join(dataDir, 'launches'));
  mkdirSync(join(dataDir, 'sessions', 's1', 'orchestra'), { recursive: true });
  writeFileSync(join(dataDir, 'sessions', 's1', 'orchestra', 'launches.log'), '+\n');
  mkdirSync(join(dataDir, 'global', 'orchestra'), { recursive: true });
  writeFileSync(join(dataDir, 'global', 'orchestra', 'launch-limit'), '1');
  mkdirSync(join(dataDir, 'global', 'orchestra'), { recursive: true });
  writeFileSync(join(dataDir, 'global', 'orchestra', 'mode'), 'off');

  assert.deepEqual(getVerdict({ stdinText: CALL, dataDir, time: 't' }), { kind: 'allow' });
  assert.equal(
    readFileSync(join(dataDir, 'sessions', 's1', 'orchestra', 'launches.log'), 'utf8'),
    '+\n',
  );
});

test('keeps denying in off the unset data dir and the unparsable payload', (t) => {
  const dataDir = makeTempDir(t);

  mkdirSync(join(dataDir, 'global', 'orchestra'), { recursive: true });
  writeFileSync(join(dataDir, 'global', 'orchestra', 'mode'), 'off');

  assert.deepEqual(getVerdict({ stdinText: CALL, dataDir: undefined, time: 't' }), {
    kind: 'deny',
    detail: `${ NO_STATE }; ${ FIX }`,
  });
  assert.deepEqual(getVerdict({ stdinText: '{', dataDir, time: 't' }), {
    kind: 'deny',
    detail: 'stdin is not JSON; the launch is blocked',
  });
});

test('obeys the session mode over the global mode', (t) => {
  const dataDir = makeTempDir(t);
  const nested = JSON.stringify({ ...FIELDS, agent_id: 'a1' });

  mkdirSync(join(dataDir, 'global', 'orchestra'), { recursive: true });
  writeFileSync(join(dataDir, 'global', 'orchestra', 'mode'), 'off');
  mkdirSync(join(dataDir, 'sessions', 's1', 'orchestra'), { recursive: true });
  writeFileSync(join(dataDir, 'sessions', 's1', 'orchestra', 'mode'), 'on');

  assert.equal(getVerdict({ stdinText: nested, dataDir, time: 't' }).kind, 'deny');

  mkdirSync(join(dataDir, 'global', 'orchestra'), { recursive: true });
  writeFileSync(join(dataDir, 'global', 'orchestra', 'mode'), 'on');
  mkdirSync(join(dataDir, 'sessions', 's1', 'orchestra'), { recursive: true });
  writeFileSync(join(dataDir, 'sessions', 's1', 'orchestra', 'mode'), 'off');

  assert.equal(getVerdict({ stdinText: nested, dataDir, time: 't' }).kind, 'allow');
});

test('denies every launch naming an invalid mode file', (t) => {
  const sessionDir = makeTempDir(t);
  const globalDir = makeTempDir(t);
  const sessionFile = join(sessionDir, 'sessions', 's1', 'orchestra', 'mode');
  const globalFile = join(globalDir, 'global', 'orchestra', 'mode');

  mkdirSync(join(sessionDir, 'sessions', 's1', 'orchestra'), { recursive: true });
  writeFileSync(join(sessionDir, 'sessions', 's1', 'orchestra', 'mode'), 'maybe');
  mkdirSync(join(globalDir, 'global', 'orchestra'), { recursive: true });
  writeFileSync(join(globalDir, 'global', 'orchestra', 'mode'), '');

  assert.deepEqual(getVerdict({ stdinText: CALL, dataDir: sessionDir, time: 't' }), {
    kind: 'deny',
    detail: `${ sessionFile } holds no mode; the person writes on or off there`,
  });
  assert.deepEqual(getVerdict({ stdinText: CALL, dataDir: globalDir, time: 't' }), {
    kind: 'deny',
    detail: `${ globalFile } holds no mode; the person writes on or off there`,
  });
  assert.equal(existsSync(join(sessionDir, 'launches')), false);
});

const CODEX = JSON.stringify({
  ...FIELDS, tool_input: { ...FIELDS.tool_input, subagent_type: 'orchestra:codex' },
});
const HYBRID_OFF = {
  kind: 'deny',
  detail: 'the hybrid mode is off in this session; the person turns it on with '
    + '/orchestra:hybrid on',
} as const;

test('refuses Codex with the hybrid mode off', (t) => {
  const dataDir = makeTempDir(t);

  assert.deepEqual(getVerdict({ stdinText: CODEX, dataDir, time: 't' }), HYBRID_OFF);
});

test('refuses Codex by the hybrid mode when the mode of orchestra cannot be read', (t) => {
  const dataDir = makeTempDir(t);

  mkdirSync(join(dataDir, 'global', 'orchestra', 'mode'), { recursive: true });
  assert.deepEqual(getVerdict({ stdinText: CODEX, dataDir, time: 't' }), HYBRID_OFF);
});

test('refuses Codex with orchestra off even with the hybrid switch on', (t) => {
  const dataDir = makeTempDir(t);
  const folder = join(dataDir, 'global', 'orchestra');

  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'hybrid'), 'on');
  writeFileSync(join(folder, 'mode'), 'off');
  assert.deepEqual(getVerdict({ stdinText: CODEX, dataDir, time: 't' }), {
    kind: 'deny',
    detail: 'orchestra is off in this session, and the hybrid mode with it; the person turns '
      + 'them on with /orchestra:switch on and /orchestra:hybrid on',
  });
});

test('allows, counts and logs Codex with the hybrid mode on', (t) => {
  const dataDir = makeTempDir(t);
  const folder = join(dataDir, 'sessions', 's1', 'orchestra');

  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'hybrid'), 'on');
  assert.deepEqual(getVerdict({ stdinText: CODEX, dataDir, time: 't' }), { kind: 'allow' });
  assert.equal(readFileSync(join(folder, 'launches.log'), 'utf8'), '+\n');
  assert.match(
    readFileSync(join(dataDir, 'global', 'orchestra', 'agents.jsonl'), 'utf8'),
    /"subject":"orchestra:codex","allowed":true/,
  );
});
