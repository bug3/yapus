import { readFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { isRecord } from '../../../../shared/is-record.ts';

// The sandbox and approval policy a Codex turn runs under, such as
// workspace-write and on-request.
export interface TurnContext {
  readonly sandbox: string;
  readonly approvalPolicy: string;
}

const MARK = '"turn_context"';

// The policies of the last turn_context line of the session's transcript,
// Codex's rollout file, which holds one from SessionStart on: the type of its
// payload's sandbox_policy, and its approval_policy, or the one key of a
// policy given as a table, such as granular. Undefined when the path is not
// absolute, the file cannot be read or no line holds both; a line that is not
// JSON, such as one Codex is still writing, is skipped.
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

  return text.split('\n').filter((line) => line.includes(MARK)).map(readLine)
    .findLast((context) => context !== undefined);
}

function readLine(line: string): TurnContext | undefined {
  let entry: unknown;

  try {
    entry = JSON.parse(line);
  } catch {
    return undefined;
  }

  if (!isRecord(entry) || entry.type !== 'turn_context' || !isRecord(entry.payload)) {
    return undefined;
  }

  const { sandbox_policy: sandbox, approval_policy: approval } = entry.payload;
  const approvalPolicy = isRecord(approval) && Object.keys(approval).length === 1
    ? Object.keys(approval)[0] : approval;

  return isRecord(sandbox) && typeof sandbox.type === 'string'
    && typeof approvalPolicy === 'string' ? { sandbox: sandbox.type, approvalPolicy } : undefined;
}
