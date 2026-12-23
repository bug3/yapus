import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { spawnWithInput } from '../../../../../../hooks/shared/spawn/spawn-with-input.ts';
import { HYBRID } from '../../../../../../hooks/shared/settings/hybrid/read-hybrid.ts';
import { writeSetting } from '../../../../../../hooks/shared/settings/write-setting.ts';
import { makeStateDirs } from '../../../../../helpers/state/make-state-dirs.ts';

const HOOKS = join(import.meta.dirname, '../../../../../../hooks');
const MAIN = join(HOOKS, 'claude/orchestra/hybrid/dive/main.ts');
const DIVE = 'contextus:deep-dive';

function run(t: TestContext, args: unknown, name = DIVE): string {
  const { stateDirectory, env } = makeStateDirs(t, { plugin: 'orchestra', origin: 'inline' });
  const input = JSON.stringify({
    session_id: 's1', tool_name: 'Workflow', tool_input: { name, args, background: true },
  });

  writeSetting({ dataDir: stateDirectory, sessionId: 's1' }, HYBRID, {
    choice: 'on', isGlobal: false,
  });

  const call = spawnWithInput(process.execPath, [MAIN], {
    input, env, encoding: 'utf8', timeout: 10000,
  });

  assert.equal(call.status, 0, call.stderr);

  return call.stdout;
}

test('adds hybrid to the object args of a deep dive and keeps the rest of the call', (t) => {
  assert.deepEqual(JSON.parse(run(t, { question: 'why?' })), {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      updatedInput: { name: DIVE, args: { question: 'why?', hybrid: true }, background: true },
    },
  });
});

test('keeps the JSON args of a deep dive as text when adding hybrid', (t) => {
  assert.deepEqual(JSON.parse(run(t, '{"question":"why?"}')), {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      updatedInput: { name: DIVE, args: '{"question":"why?","hybrid":true}', background: true },
    },
  });
});

test('leaves a deep dive with hybrid false alone', (t) => {
  assert.equal(run(t, { hybrid: false }), '');
});

test('leaves another workflow alone', (t) => {
  assert.equal(run(t, {}, 'other:deep-dive'), '');
});

test('leaves args that do not parse alone', (t) => {
  assert.equal(run(t, '{'), '');
});
