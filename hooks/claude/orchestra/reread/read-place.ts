import { isRecord } from '../../../shared/is-record.ts';
import { isSafeId } from '../../../shared/is-safe-id.ts';
import { resolveStateDirectory } from '../../../shared/state/resolve-state-directory.ts';
import type { Place } from './read-baseline.ts';

// The place a hook's input names, or undefined when it names none: no state
// directory, no safe session id or no directory.
export function readPlace(payload: unknown, env: NodeJS.ProcessEnv): Place | undefined {
  const state = resolveStateDirectory(env.CLAUDE_PLUGIN_DATA, env);

  if (state.kind === 'invalid') {
    throw new Error(state.detail);
  }

  return state.kind === 'resolved' && isRecord(payload) && isSafeId(payload.session_id)
    && typeof payload.cwd === 'string' && payload.cwd !== ''
    ? { sessionId: payload.session_id, directory: payload.cwd, dataDirectory: state.path, env }
    : undefined;
}
