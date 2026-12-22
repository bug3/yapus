import { text } from 'node:stream/consumers';
import { getWithinLimit } from '../../../../shared/get-within-limit.ts';
import { isRecord } from '../../../../shared/is-record.ts';
import { toAgentType } from '../../../shared/to-agent-type.ts';
import { getCommand } from '../start/get-context.ts';

const LIMIT_SECONDS = 5;

function matches(payload: unknown): boolean {
  if (!isRecord(payload) || payload.tool_name !== 'Bash'
    || (payload.hook_event_name !== undefined && payload.hook_event_name !== 'PreToolUse')
    || payload.agent_type !== toAgentType('codex') || !isRecord(payload.tool_input)) {
    return false;
  }

  const { command } = payload.tool_input;

  return typeof command === 'string' && command.trim() === getCommand(payload, process.env);
}

try {
  const input = await getWithinLimit(text(process.stdin), LIMIT_SECONDS);

  if (input === undefined) {
    process.exit(0);
  }

  if (matches(JSON.parse(input))) {
    const hookSpecificOutput = {
      hookEventName: 'PreToolUse',
      permissionDecision: 'allow',
      permissionDecisionReason: 'The Codex courier is running its exact start command.',
    };

    process.stdout.write(`${ JSON.stringify({ hookSpecificOutput }) }\n`);
  }
} catch {
  // Leave the decision to the person's permissions.
}
