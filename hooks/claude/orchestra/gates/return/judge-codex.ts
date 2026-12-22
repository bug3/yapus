import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { isSafeId } from '../../../../shared/is-safe-id.ts';
import { blocked } from '../../codex/record/finish-job.ts';
import { prepareDirectory, readJob, type Result } from '../../codex/record/read-job.ts';
import { hasFollowUp } from './has-follow-up.ts';
import type { Stop } from './parse-stop.ts';

const MAX_SEND_BACKS = 3;
const AGAIN = 'Codex has not ended: run the command of your start context again and return '
  + 'what it prints at last';
const NO_ANSWER = 'BLOCKED\nnone\nCodex gave no answer';

export interface Judgment {
  readonly reason: string;
  readonly detail?: string;
}

// A workflow delivers structured fields directly to its script. Its stop
// can establish completion but has no text to compare.
export function judgeCodex(
  stop: Stop,
  projectRoot: string | undefined,
  isWorkflow: boolean,
): Judgment {
  const { sessionId, agentId } = stop;

  if (projectRoot === undefined || !isAbsolute(projectRoot) || !isSafeId(agentId)) {
    // With no safe place for the counter, stop_hook_active bounds the retry.
    return stop.isRetry
      ? { reason: 'not the stored text' }
      : { reason: 'missing project or agent id', detail: AGAIN };
  }

  const job = readJob(projectRoot, sessionId, agentId);
  const directory = prepareDirectory(projectRoot, sessionId, agentId);
  const text = job.kind === 'ended' ? getReturn(job.result, directory, stop) : NO_ANSWER;

  const path = join(directory, 'send-backs');

  if (job.kind === 'ended' && (isWorkflow || text.trim() === stop.message?.trim())) {
    // A later message to this courier starts a count of its own.
    rmSync(path, { force: true });

    return { reason: '' };
  }

  const count = existsSync(path) ? Number(readFileSync(path, 'utf8')) : 0;
  const reason = 'not the stored text';

  if (count >= MAX_SEND_BACKS) {
    return { reason };
  }

  writeFileSync(path, String(count + 1));

  if (job.kind !== 'ended' && count + 1 < MAX_SEND_BACKS) {
    return { reason, detail: AGAIN };
  }

  return { reason, detail: `return exactly this text and nothing else:\n${ text }` };
}

// The text the program stored or, after a second question, the way to ask
// it: the courier would answer it itself or give the first answer again.
function getReturn(result: Result, directory: string, stop: Stop): string {
  if (!hasFollowUp(stop.transcriptPath, result.endedAt)) {
    return result.text;
  }

  const carried = result.kind === 'answered'
    ? `This agent carried one brief; its answer stands in ${ join(directory, 'answer.md') }. `
      + 'Launch a new orchestra:codex for the next question and name that file in it.'
    : 'This agent carried one brief and brought no answer. Launch a new orchestra:codex with the '
      + 'whole brief.';

  return blocked(directory, 'refused', carried).text;
}
