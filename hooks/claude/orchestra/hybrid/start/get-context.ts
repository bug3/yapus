import { isRecord } from '../../../../shared/is-record.ts';
import { isSafeId } from '../../../../shared/is-safe-id.ts';
import { isHybridOn } from '../../../../shared/settings/hybrid/is-hybrid-on.ts';
import { resolveStateDirectory } from '../../../../shared/state/resolve-state-directory.ts';
import { formatRules } from '../format-rules.ts';

// Give the rules only when both switches are on. An unreadable template throws.
export function getContext(payload: unknown, env: NodeJS.ProcessEnv): string | undefined {
  const state = resolveStateDirectory(env.CLAUDE_PLUGIN_DATA, env);

  if (state.kind !== 'resolved' || !isRecord(payload) || !isSafeId(payload.session_id)
    || !isHybridOn(state.path, payload.session_id)) {
    return undefined;
  }

  return formatRules({ dataDir: state.path, sessionId: payload.session_id }).trimEnd();
}
