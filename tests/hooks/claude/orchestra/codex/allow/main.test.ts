import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { test } from 'node:test';
import { getContext } from '../../../../../../hooks/claude/orchestra/codex/start/get-context.ts';
import { RUN_SH } from '../../../../../../hooks/shared/shell/format-run-command.ts';
import { makeStateDirs } from '../../../../../helpers/state/make-state-dirs.ts';

test('allows only the Bash command from this courier start', (t) => {
  const { env, home } = makeStateDirs(t, { plugin: 'orchestra', origin: 'inline' });
  const start = {
    session_id: 's1', agent_id: 'a1', agent_type: 'orchestra:codex',
    transcript_path: join(home, "Ada's Files", 's1.jsonl'), cwd: home,
  };
  const command = getContext(start, env)?.split('\n')[2];

  assert.ok(command !== undefined);

  const payload = {
    ...start, tool_name: 'Bash', hook_event_name: 'PreToolUse',
    tool_input: { command: `  ${ command }\n` },
  };

  function hook(input: string): string {
    const call = spawnSync('bash', [RUN_SH, 'claude/orchestra/codex/allow'], {
      env, input, encoding: 'utf8', timeout: 5000,
    });

    assert.equal(call.status, 0, call.stderr);

    return call.stdout;
  }

  assert.deepEqual(JSON.parse(hook(JSON.stringify(payload))), {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'allow',
      permissionDecisionReason: 'The Codex courier is running its exact start command.',
    },
  });

  for (const change of [
    { agent_type: 'orchestra:reader' }, { agent_id: 'a2' }, { agent_id: undefined },
    { session_id: 's2' }, { transcript_path: join(home, 'other.jsonl') },
    { tool_name: 'Write' }, { tool_input: { command: `${ command } && pwd` } },
    { hook_event_name: 'PostToolUse' }, { tool_input: {} }, { tool_input: { command: 1 } },
  ]) {
    assert.equal(hook(JSON.stringify({ ...payload, ...change })), '');
  }

  assert.equal(hook('{'), '');
});
