import { readFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { isRecord } from '../../../../shared/is-record.ts';

// The sandbox and approval policy a Codex turn runs under, such as
// workspace-write and on-request, the policy as Codex names it, whether or
// not a run supports it.
export interface TurnContext {
  readonly sandbox: string;
  readonly approvalPolicy: string;
}

const SANDBOXES: readonly string[] = ['read-only', 'workspace-write', 'danger-full-access'];
const GRANULAR: readonly string[] = [
  'rules', 'sandbox_approval', 'skill_approval', 'request_permissions', 'mcp_elicitations',
];

// The policies of the last turn_context line of the session's transcript,
// Codex's rollout file, which holds one from SessionStart on: the type of its
// payload's sandbox_policy, and its approval_policy: granular for a table of
// the granular flags known here, another table as its JSON text. Undefined
// when the path is not absolute or the latest context is unreadable, has an
// unknown sandbox or names no approval policy.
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

  const approvalPolicy = isRecord(approval) ? nameTable(approval) : approval;

  return typeof approvalPolicy === 'string' && approvalPolicy !== ''
    ? { sandbox: sandbox.type, approvalPolicy } : undefined;
}

function nameTable(approval: Readonly<Record<string, unknown>>): string {
  const { granular } = approval;

  return Object.keys(approval).length === 1 && isRecord(granular)
    && Object.keys(granular).length > 0
    && Object.entries(granular).every(([key, flag]) =>
      GRANULAR.includes(key) && typeof flag === 'boolean')
    ? 'granular' : JSON.stringify(approval);
}
