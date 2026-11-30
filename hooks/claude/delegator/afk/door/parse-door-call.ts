import { isRecord } from '../../../../shared/is-record.ts';
import { isSafeId } from '../../../../shared/is-safe-id.ts';

// The two events the door answers: a tool call before it runs, and the
// permission prompt Claude Code would still open for one.
export const DOOR_EVENTS = ['PreToolUse', 'PermissionRequest'] as const;

export type DoorEvent = (typeof DOOR_EVENTS)[number];

// A tool call as the door reads it from the hook's input. A subagent's call
// carries the main session's id and its own agent id and type (F13).
export interface DoorCall {
  readonly event: DoorEvent;
  readonly sessionId: string;
  readonly tool: string;
  readonly input: Readonly<Record<string, unknown>>;
  readonly cwd: string | undefined;
  readonly permissionMode: string | undefined;
  readonly agentId: string | undefined;
  readonly agentType: string | undefined;
}

// The call in the hook's stdin, or undefined when stdin is not a tool call
// of one of the door's events with a safe session id and a tool name.
export function parseDoorCall(stdinText: string): DoorCall | undefined {
  let payload: unknown;

  try {
    payload = JSON.parse(stdinText);
  } catch {
    return undefined;
  }

  if (!isRecord(payload)) {
    return undefined;
  }

  const {
    hook_event_name: eventName,
    session_id: sessionId,
    tool_name: tool,
    tool_input: input,
  } = payload;
  const event = DOOR_EVENTS.find((known) => known === eventName);

  if (event === undefined || !isSafeId(sessionId) || typeof tool !== 'string' || tool === '') {
    return undefined;
  }

  return {
    event,
    sessionId,
    tool,
    input: isRecord(input) ? input : {},
    cwd: getString(payload.cwd),
    permissionMode: getString(payload.permission_mode),
    agentId: getString(payload.agent_id),
    agentType: getString(payload.agent_type),
  };
}

function getString(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}
