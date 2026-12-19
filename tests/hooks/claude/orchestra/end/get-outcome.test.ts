import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { getOutcome } from '../../../../../hooks/claude/orchestra/end/get-outcome.ts';
import { makeTempDir } from '../../../../helpers/make-temp-dir.ts';

const NO_STATE = 'no state directory: CLAUDE_PLUGIN_DATA is not set, or neither '
  + 'CLAUDE_CONFIG_DIR nor HOME is';
const FIX = 'set CLAUDE_CONFIG_DIR or HOME, or reinstall the plugin';

const END = JSON.stringify({
  session_id: 's1',
  tool_name: 'Agent',
  tool_use_id: 'toolu_1',
  tool_input: { subagent_type: 'orchestra:runner', description: '[standard] run it' },
  tool_response: {
    status: 'completed',
    agentId: 'a1',
    content: [{ type: 'text', text: 'DONE\nok' }],
    totalDurationMs: 40,
  },
});

test('records a completed launch as one end row, leaving absent fields out', (t) => {
  const dataDir = makeTempDir(t);

  assert.deepEqual(getOutcome({ stdinText: END, dataDir, time: 't' }), { kind: 'recorded' });
  assert.equal(
    readFileSync(join(dataDir, 'global', 'orchestra', 'agents.jsonl'), 'utf8'),
    '{"time":"t","hook":"end","sessionId":"s1","subject":"orchestra:runner","toolUseId":"toolu_1",'
      + '"agentId":"a1","status":"completed","durationMs":40,"word":"DONE","length":7,'
      + '"capped":false}\n',
  );
});

test('records the output file of a background launch, and none that is no string', (t) => {
  const dataDir = makeTempDir(t);

  for (const outputFile of ['/tasks/a2.output', 7]) {
    const stdinText = JSON.stringify({
      session_id: 's1',
      tool_name: 'Agent',
      tool_input: { subagent_type: 'orchestra:runner' },
      tool_response: { status: 'async_launched', agentId: 'a2', outputFile },
    });

    assert.deepEqual(getOutcome({ stdinText, dataDir, time: 't' }), { kind: 'recorded' });
  }

  assert.equal(
    readFileSync(join(dataDir, 'global', 'orchestra', 'agents.jsonl'), 'utf8'),
    '{"time":"t","hook":"end","sessionId":"s1","subject":"orchestra:runner","agentId":"a2",'
      + '"status":"async_launched","outputFile":"/tasks/a2.output","capped":false}\n'
      + '{"time":"t","hook":"end","sessionId":"s1","subject":"orchestra:runner","agentId":"a2",'
      + '"status":"async_launched","capped":false}\n',
  );
});

test('fails without a row when the plugin data directory is unset or empty', () => {
  const outcomes = [
    getOutcome({ stdinText: END, dataDir: undefined, time: 't' }),
    getOutcome({ stdinText: END, dataDir: '', time: 't' }),
  ];
  const failure = {
    kind: 'failure',
    detail: `${ NO_STATE }; ${ FIX }`,
  };

  assert.deepEqual(outcomes, [failure, failure]);
});

test('fails without a row on stdin it cannot read', (t) => {
  const dataDir = makeTempDir(t);

  assert.deepEqual(getOutcome({ stdinText: '{', dataDir, time: 't' }), {
    kind: 'failure',
    detail: 'stdin is not JSON; the end is not recorded',
  });
  assert.equal(existsSync(join(dataDir, 'global', 'orchestra', 'agents.jsonl')), false);
});
