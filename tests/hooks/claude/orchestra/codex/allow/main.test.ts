import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { spawnWithInput } from '../../../../../../hooks/shared/spawn/spawn-with-input.ts';
import { getContext } from '../../../../../../hooks/claude/orchestra/codex/start/get-context.ts';
import {
  formatRunCommand,
  RUN_SH,
} from '../../../../../../hooks/shared/shell/format-run-command.ts';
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

  assert.deepEqual(JSON.parse(hook(env, JSON.stringify(payload))), {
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
    assert.equal(hook(env, JSON.stringify({ ...payload, ...change })), '');
  }

  assert.equal(hook(env, '{'), '');
});

test('allows the exact outcome command for any agent of this session', (t) => {
  const { env, stateDirectory } = makeStateDirs(t, { plugin: 'orchestra', origin: 'inline' });
  const command = formatRunCommand('claude/orchestra/hybrid/outcome', [
    stateDirectory, 's1', 'job-1', 'same',
  ]);
  const payload = {
    session_id: 's1', tool_name: 'Bash', hook_event_name: 'PreToolUse',
    tool_input: { command: `  ${ command }\n` },
  };

  for (const agent of [{}, { agent_type: 'orchestra:reader', agent_id: 'a2' }]) {
    const output = hook(env, JSON.stringify({ ...payload, ...agent }));

    assert.deepEqual(JSON.parse(output), {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'allow',
        permissionDecisionReason: 'The agent is recording a Codex outcome for this session.',
      },
    });
  }

  for (const other of [
    command.replace(' s1 ', ' s2 '), command.replace(stateDirectory, '/other'),
    command.replace('job-1', 'bad_job'), command.replace('same', 'unknown'),
    `${ command }; pwd`, `${ command } && pwd`,
  ]) {
    assert.equal(hook(env, JSON.stringify({ ...payload, tool_input: { command: other } })), '');
  }
});

function hook(env: NodeJS.ProcessEnv, input: string): string {
  const call = spawnWithInput('bash', [RUN_SH, 'claude/orchestra/codex/allow'], {
    env, input, encoding: 'utf8', timeout: 5000,
  });

  assert.equal(call.status, 0, call.stderr);

  return call.stdout;
}
