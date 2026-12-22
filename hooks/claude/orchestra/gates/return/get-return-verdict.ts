import { toAgentType } from '../../../shared/to-agent-type.ts';
import { judgeCodex, type Judgment } from './judge-codex.ts';
import { RETURN_CAP_CHARACTERS } from '../../contract/get-context.ts';
import type { ReturnRow } from '../../record-agent-row.ts';
import { recordAgentRow } from '../../record-agent-row.ts';
import { getOwnTasks } from './get-own-tasks.ts';
import type { TranscriptStats } from './get-transcript-stats.ts';
import { readTranscriptStats } from './get-transcript-stats.ts';
import { isWorkflowAgent } from './is-workflow-agent.ts';
import { MISSING_FIELDS, parseStop, type RunningShell, type Stop } from './parse-stop.ts';

// The reason logged for a stop sent back to wait; the agent report leaves
// such a stop out of the returns.
export const STILL_RUNS = 'return while a command still runs';

export interface Input {
  readonly stdinText: string;
  // The state directory, undefined when it is unconfigured or invalid; without
  // it the stop is judged but not logged, as blocking would send every
  // subagent back for good.
  readonly dataDir: string | undefined;
  readonly time: string;
  readonly projectRoot?: string | undefined;
}

export type ReturnVerdict =
  | { readonly kind: 'pass' }
  | { readonly kind: 'repeat'; readonly detail: string }
  | { readonly kind: 'shorten'; readonly detail: string };

// The courier must deliver the stored answer. Other agents keep the length
// cap on the first try and pass without a message in a workflow. A runner is
// also sent back, once, while a command it started still runs, but for one that
// passed a limit it had set (getOwnTasks): its report would lack that command's
// exit code.
export function getReturnVerdict(input: Input): ReturnVerdict {
  const parsed = parseStop(input.stdinText);

  if (parsed.kind === 'failure') {
    return { kind: 'shorten', detail: `${ parsed.reason }; the stop is blocked` };
  }

  const { stop } = parsed;
  const { message } = stop;
  const isWorkflow = stop.transcriptPath !== undefined && isWorkflowAgent(stop.transcriptPath);

  if (stop.agentType === toAgentType('codex')) {
    const judgment = judgeCodex(stop, input.projectRoot ?? stop.cwd, isWorkflow);

    if (!isWorkflow || judgment.reason !== '') {
      record(input, stop, judgment);
    }

    return judgment.detail === undefined
      ? { kind: 'pass' }
      : { kind: 'repeat', detail: judgment.detail };
  }

  if (isWorkflow) {
    return { kind: 'pass' };
  }

  if (message === undefined) {
    return { kind: 'shorten', detail: `${ MISSING_FIELDS }; the stop is blocked` };
  }

  const { length } = message;
  const isOver = length > RETURN_CAP_CHARACTERS;
  const isSentBack = isOver && !stop.isRetry;
  const running = getUnfinished(stop);

  if (running.length > 0) {
    const detail = [getWaitDetail(running), ...isOver ? [getCapDetail(length)] : []].join('; ');

    record(input, stop, { reason: STILL_RUNS, detail });

    return { kind: 'repeat', detail };
  }

  const reason = isOver ? `${ String(length) } characters` : '';

  if (!isSentBack) {
    record(input, stop, { reason });

    return { kind: 'pass' };
  }

  const detail = getCapDetail(length);

  record(input, stop, { reason, detail });

  return { kind: 'shorten', detail };
}

// The shells a runner's first stop leaves running; none for another agent.
function getUnfinished(stop: Stop): RunningShell[] {
  return stop.agentType === toAgentType('runner') && !stop.isRetry
    ? getOwnTasks(stop.runningShells, stop.transcriptPath)
    : [];
}

function getWaitDetail(running: readonly RunningShell[]): string {
  const waits = running.map(({ command }) => `\`${ command }\` still runs in the background; `
    + 'wait until it has ended, do not start it again');

  return `${ waits.join('; ') }, then return the report of every command`;
}

function getCapDetail(length: number): string {
  return `the return has ${ String(length) } characters, over the cap of `
    + `${ String(RETURN_CAP_CHARACTERS) }; return the most useful part, say what was cut `
    + 'and name the follow-up questions';
}

function record(input: Input, stop: Stop, judgment: Judgment): void {
  const message = stop.message ?? '';

  if (input.dataDir !== undefined && input.dataDir !== '') {
    recordAgentRow(input.dataDir, {
      time: input.time,
      hook: 'return',
      sessionId: stop.sessionId,
      subject: stop.agentType,
      allowed: judgment.detail === undefined,
      reason: judgment.reason,
      agentId: stop.agentId,
      status: getFirstWord(message, 0) ?? '',
      verdict: getFirstWord(message, 1),
      length: message.length,
      ...getTotals(readTranscriptStats(stop.transcriptPath)),
    });
  }
}

// The first word of the message's non-empty line at index, or undefined
// when the message has fewer lines.
function getFirstWord(message: string, index: number): string | undefined {
  const lines = message.split('\n').map((line) => line.trim()).filter((line) => line !== '');

  return lines[index]?.split(/\s+/u)[0];
}

function getTotals(stats: TranscriptStats | undefined): Pick<ReturnRow, keyof TranscriptStats> {
  return {
    turns: stats?.turns,
    toolUses: stats?.toolUses,
    tokens: stats?.tokens,
    durationMs: stats?.durationMs,
    model: stats?.model,
  };
}
