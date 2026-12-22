import { isRecord } from '../../../../shared/is-record.ts';
import { formatRunCommand } from '../../../../shared/shell/format-run-command.ts';
import { resolveStateDirectory } from '../../../../shared/state/resolve-state-directory.ts';
import { parseCall } from '../run/parse-call.ts';

export function getContext(payload: unknown, env: NodeJS.ProcessEnv): string | undefined {
  const command = getCommand(payload, env);

  if (command === undefined) {
    return undefined;
  }

  return `Run this command with the Bash tool, its timeout at 175000:\n\n${ command }\n\n`
    + 'When it prints RUNNING, run it again, as often as it does. What it prints at last is '
    + 'your whole return.';
}

export function getCommand(payload: unknown, env: NodeJS.ProcessEnv): string | undefined {
  const state = resolveStateDirectory(env.CLAUDE_PLUGIN_DATA, env);

  if (state.kind !== 'resolved' || !isRecord(payload)) {
    return undefined;
  }

  const call = parseCall([
    state.path, payload.session_id, payload.agent_id,
    env.CLAUDE_PROJECT_DIR ?? payload.cwd, payload.transcript_path, payload.cwd,
  ]);

  if (call === undefined) {
    return undefined;
  }

  return formatRunCommand('claude/orchestra/codex/run', [
    call.dataDir, call.sessionId, call.agentId, call.projectRoot, call.transcript, call.cwd,
  ]);
}
