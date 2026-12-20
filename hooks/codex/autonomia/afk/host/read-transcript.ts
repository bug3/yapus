import { readFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { isRecord } from '../../../../shared/is-record.ts';

// The sandbox and approval policy a Codex turn runs under, such as
// workspace-write and on-request.
export interface TurnContext {
  readonly sandbox: string;
  readonly approvalPolicy: string;
}

const SANDBOXES: readonly string[] = ['read-only', 'workspace-write', 'danger-full-access'];
const APPROVALS: readonly string[] = ['on-request', 'never'];
const GRANULAR: readonly string[] = [
  'rules', 'sandbox_approval', 'skill_approval', 'request_permissions', 'mcp_elicitations',
];

// The policies of the last turn_context line of the session's transcript,
// Codex's rollout file, which holds one from SessionStart on: the type of its
// payload's sandbox_policy, and its approval_policy, or the one key of a
// policy given as a table, such as granular. Undefined when the path is not
// absolute or the latest context is unreadable or has unknown policies.
export function readTranscript(path: unknown): TurnContext | undefined {
  if (typeof path !== 'string' || !isAbsolute(path)) {
    return undefined;
  }

  let text: string;

  try {
    text = readFileSync(path, 'utf8');
  } catch {
    return undefined;
  }

  for (const line of text.split('\n').reverse()) {
    if (line.trim() === '') {
      continue;
    }

    let entry: unknown;

    try {
      entry = JSON.parse(line);
    } catch {
      return undefined;
    }

    if (isRecord(entry) && entry.type === 'turn_context') {
      return policies(entry.payload);
    }
  }

  return undefined;
}

function policies(payload: unknown): TurnContext | undefined {
  if (!isRecord(payload)) {
    return undefined;
  }

  const { sandbox_policy: sandbox, approval_policy: approval } = payload;

  if (!isRecord(sandbox) || typeof sandbox.type !== 'string'
    || !SANDBOXES.includes(sandbox.type)) {
    return undefined;
  }

  if (isRecord(approval) && Object.keys(approval).length === 1 && isRecord(approval.granular)
    && Object.keys(approval.granular).length > 0
    && Object.entries(approval.granular).every(([key, flag]) =>
      GRANULAR.includes(key) && typeof flag === 'boolean')) {
    return { sandbox: sandbox.type, approvalPolicy: 'granular' };
  }

  return typeof approval === 'string' && APPROVALS.includes(approval)
    ? { sandbox: sandbox.type, approvalPolicy: approval } : undefined;
}
