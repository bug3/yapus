import { isRecord } from '../../../../shared/is-record.ts';
import { isSafeId } from '../../../../shared/is-safe-id.ts';

// The two events the stop hook answers: a turn about to end, and a turn
// that an API error ended, which no hook can continue.
export const STOP_EVENTS = ['Stop', 'StopFailure'] as const;

export type StopEvent = (typeof STOP_EVENTS)[number];

// A stop as the hook reads it from its input.
export interface StopInput {
  readonly event: StopEvent;
  readonly sessionId: string;
  readonly permissionMode: string | undefined;
  // Whether a background task of type subagent is running, whose completion
  // starts a new turn by itself.
  readonly isSubagentRunning: boolean;
  // Whether a background task of type shell is running, whose completion
  // starts a new turn too; a completed one counts for nothing.
  readonly isShellRunning: boolean;
  // Whether a background task of type workflow is running, whose completion
  // starts a new turn: measured 2026-12-10 in Claude Code 2.1.341, whose
  // Stop after a one-agent workflow ended held "background_tasks":[].
  readonly isWorkflowRunning: boolean;
}

const SUBAGENT = 'subagent';
const SHELL = 'shell';
const WORKFLOW = 'workflow';
const RUNNING = 'running';

// The stop in the hook's stdin, or undefined when stdin is not a Stop or
// StopFailure input with a safe session id.
export function parseStopInput(stdinText: string): StopInput | undefined {
  let payload: unknown;

  try {
    payload = JSON.parse(stdinText);
  } catch {
    return undefined;
  }

  if (!isRecord(payload)) {
    return undefined;
  }

  const { hook_event_name: eventName, session_id: sessionId } = payload;
  const event = STOP_EVENTS.find((known) => known === eventName);

  if (event === undefined || !isSafeId(sessionId)) {
    return undefined;
  }

  const { permission_mode: permissionMode, background_tasks: tasks } = payload;

  return {
    event,
    sessionId,
    permissionMode: typeof permissionMode === 'string' ? permissionMode : undefined,
    isSubagentRunning: Array.isArray(tasks) && tasks.some((task) => isRunningSubagent(task)),
    isShellRunning: Array.isArray(tasks) && tasks.some((task) => isRunningShell(task)),
    isWorkflowRunning: Array.isArray(tasks) && tasks.some((task) => isRunningWorkflow(task)),
  };
}

function isRunningSubagent(task: unknown): boolean {
  return isRecord(task) && task.type === SUBAGENT && task.status === RUNNING;
}

function isRunningShell(task: unknown): boolean {
  return isRecord(task) && task.type === SHELL && task.status === RUNNING;
}

function isRunningWorkflow(task: unknown): boolean {
  return isRecord(task) && task.type === WORKFLOW && task.status === RUNNING;
}
