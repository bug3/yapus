import type { Decision } from './get-door-answer.ts';
import type { DoorEvent } from './parse-door-call.ts';

// The door's decision as the JSON its event takes on stdout: PreToolUse's
// permissionDecision with its reason, or PermissionRequest's decision with
// a behavior and, for a refusal, its message (F7, F14).
export function formatDoorOutput(event: DoorEvent, decision: Decision): string {
  switch (event) {
    case 'PreToolUse':
      return JSON.stringify({
        hookSpecificOutput: {
          hookEventName: event,
          permissionDecision: decision.kind,
          ...decision.kind === 'deny' ? { permissionDecisionReason: decision.reason } : {},
        },
      });
    case 'PermissionRequest':
      return JSON.stringify({
        hookSpecificOutput: {
          hookEventName: event,
          decision: {
            behavior: decision.kind,
            ...decision.kind === 'deny' ? { message: decision.reason } : {},
          },
        },
      });
  }
}
