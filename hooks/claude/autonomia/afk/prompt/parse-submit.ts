import { isRecord } from '../../../../shared/is-record.ts';
import { isSafeId } from '../../../../shared/is-safe-id.ts';

// What UserPromptSubmit reports: the session, the text as typed, the
// permission mode, absent when the payload names none, and the directory the
// session works in, which follows a worktree it entered or a cd, left out
// unless a string.
export interface Submit {
  readonly sessionId: string;
  readonly prompt: string;
  readonly permissionMode: string | undefined;
  readonly cwd?: string;
}

export type ParsedSubmit =
  | { readonly kind: 'submit'; readonly submit: Submit }
  | { readonly kind: 'failure'; readonly reason: string };

export function parseSubmit(stdinText: string): ParsedSubmit {
  let payload: unknown;

  try {
    payload = JSON.parse(stdinText);
  } catch {
    return makeFailure('stdin is not JSON');
  }

  if (!isRecord(payload)) {
    return makeFailure('stdin is not a JSON object');
  }

  const { session_id: sessionId, prompt, permission_mode: permissionMode, cwd } = payload;

  if (!isSafeId(sessionId)) {
    return makeFailure('session_id is not letters, digits and hyphens');
  }

  if (typeof prompt !== 'string') {
    return makeFailure('prompt is not a string');
  }

  if (permissionMode !== undefined && typeof permissionMode !== 'string') {
    return makeFailure('permission_mode is not a string');
  }

  return {
    kind: 'submit',
    submit: { sessionId, prompt, permissionMode, ...typeof cwd === 'string' ? { cwd } : {} },
  };
}

function makeFailure(reason: string): ParsedSubmit {
  return { kind: 'failure', reason };
}
