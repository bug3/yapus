import { isRecord } from '../../../../shared/is-record.ts';
import { isSafeId } from '../../../../shared/is-safe-id.ts';
import { isHybridOn } from '../../../../shared/settings/hybrid/is-hybrid-on.ts';
import { resolveStateDirectory } from '../../../../shared/state/resolve-state-directory.ts';

// Keep the form of the args Claude Code sent. A call outside the mode,
// unreadable args or an explicit choice of hybrid gets no update.
export function getUpdatedInput(
  payload: unknown,
  env: NodeJS.ProcessEnv,
): Readonly<Record<string, unknown>> | undefined {
  if (!isRecord(payload) || payload.tool_name !== 'Workflow' || !isSafeId(payload.session_id)
    || !isRecord(payload.tool_input) || payload.tool_input.name !== 'contextus:deep-dive') {
    return undefined;
  }

  const state = resolveStateDirectory(env.CLAUDE_PLUGIN_DATA, env);

  if (state.kind !== 'resolved' || !isHybridOn(state.path, payload.session_id)) {
    return undefined;
  }

  const input = payload.tool_input;
  const args = typeof input.args === 'string' ? parseArgs(input.args) : input.args;

  if (!isRecord(args) || 'hybrid' in args) {
    return undefined;
  }

  const updated = { ...args, hybrid: true };

  return { ...input, args: typeof input.args === 'string' ? JSON.stringify(updated) : updated };
}

function parseArgs(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
