import { isRecord } from '../../../../shared/is-record.ts';
import { isSafeId } from '../../../../shared/is-safe-id.ts';

// What a stop that lacks a field the gate judges by is refused with.
export const MISSING_FIELDS = 'agent_type, last_assistant_message or stop_hook_active is missing';

// A command of the Bash tool that Claude Code runs in the background.
export interface RunningShell {
  readonly id: string;
  readonly command: string;
}

export interface Stop {
  readonly sessionId: string;
  readonly agentType: string;
  readonly cwd?: string;
  // The subagent's return; undefined when the payload lacks it.
  readonly message: string | undefined;
  // Claude Code sets stop_hook_active when a stop hook already sent the
  // subagent back once.
  readonly isRetry: boolean;
  // The id that names the subagent's transcript and meta file; undefined
  // when the payload lacks it.
  readonly agentId: string | undefined;
  // The path of the subagent's transcript, a JSONL file; undefined when the
  // payload lacks it.
  readonly transcriptPath: string | undefined;
  // Those of the whole session, not of the subagent alone; none when the
  // payload lacks the list.
  readonly runningShells: readonly RunningShell[];
}

export type Parsed =
  | { readonly kind: 'stop'; readonly stop: Stop }
  | { readonly kind: 'failure'; readonly reason: string };

export function parseStop(stdinText: string): Parsed {
  let payload: unknown;

  try {
    payload = JSON.parse(stdinText);
  } catch {
    return makeFailure('stdin is not JSON');
  }

  if (!isRecord(payload)) {
    return makeFailure('stdin is not a JSON object');
  }

  const {
    session_id: sessionId,
    agent_type: agentType,
    last_assistant_message: message,
    stop_hook_active: isRetry = false,
    agent_id: agentId,
    agent_transcript_path: transcriptPath,
    background_tasks: tasks,
  } = payload;

  if (!isSafeId(sessionId)) {
    return makeFailure('session_id is not letters, digits and hyphens');
  }

  const hasFields = typeof agentType === 'string'
    && (message === undefined || typeof message === 'string');

  if (!hasFields || typeof isRetry !== 'boolean') {
    return makeFailure(MISSING_FIELDS);
  }

  return {
    kind: 'stop',
    stop: {
      sessionId,
      agentType,
      ...typeof payload.cwd === 'string' ? { cwd: payload.cwd } : {},
      message,
      isRetry,
      agentId: typeof agentId === 'string' ? agentId : undefined,
      transcriptPath: typeof transcriptPath === 'string' ? transcriptPath : undefined,
      runningShells: getRunningShells(tasks),
    },
  };
}

function getRunningShells(tasks: unknown): RunningShell[] {
  return Array.isArray(tasks)
    ? tasks.map((task) => getRunningShell(task)).filter((shell) => shell !== undefined)
    : [];
}

function getRunningShell(task: unknown): RunningShell | undefined {
  if (!isRecord(task) || task.type !== 'shell' || task.status !== 'running') {
    return undefined;
  }

  const { id, command } = task;

  return typeof id === 'string' && typeof command === 'string' ? { id, command } : undefined;
}

function makeFailure(reason: string): Parsed {
  return { kind: 'failure', reason };
}
