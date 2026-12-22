import { isRecord } from '../../../../shared/is-record.ts';
import { isSafeId } from '../../../../shared/is-safe-id.ts';
import { formatRunCommand } from '../../../../shared/shell/format-run-command.ts';
import { resolveStateDirectory } from '../../../../shared/state/resolve-state-directory.ts';
import { toAgentType } from '../../../shared/to-agent-type.ts';
import { OUTCOMES } from '../../record-agent-row.ts';
import { getCommand } from '../start/get-context.ts';

const OUTCOME = 'claude/orchestra/hybrid/outcome';

// Give a reason only for this courier's start or this session's exact outcome command.
export function getAllowReason(payload: unknown, env: NodeJS.ProcessEnv): string | undefined {
  if (!isRecord(payload) || payload.tool_name !== 'Bash'
    || (payload.hook_event_name !== undefined && payload.hook_event_name !== 'PreToolUse')
    || !isRecord(payload.tool_input) || typeof payload.tool_input.command !== 'string') {
    return undefined;
  }

  const command = payload.tool_input.command.trim();

  if (payload.agent_type === toAgentType('codex') && command === getCommand(payload, env)) {
    return 'The Codex courier is running its exact start command.';
  }

  const words = command.split(' ');
  const job = words.at(-2);
  const outcome = OUTCOMES.find((choice) => choice === words.at(-1));

  if (!isSafeId(payload.session_id) || !isSafeId(job) || outcome === undefined) {
    return undefined;
  }

  const state = resolveStateDirectory(env.CLAUDE_PLUGIN_DATA, env);

  if (state.kind === 'resolved'
    && command === formatRunCommand(OUTCOME, [state.path, payload.session_id, job, outcome])) {
    return 'The agent is recording a Codex outcome for this session.';
  }

  return undefined;
}
