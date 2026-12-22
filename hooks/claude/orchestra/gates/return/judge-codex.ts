import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { isSafeId } from '../../../../shared/is-safe-id.ts';
import { prepareDirectory, readJob } from '../../codex/record/read-job.ts';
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

  if (job.kind === 'ended' && (isWorkflow || job.result.text.trim() === stop.message?.trim())) {
    return { reason: '' };
  }

  const path = join(prepareDirectory(projectRoot, sessionId, agentId), 'send-backs');
  const count = existsSync(path) ? Number(readFileSync(path, 'utf8')) : 0;
  const reason = 'not the stored text';

  if (count >= MAX_SEND_BACKS) {
    return { reason };
  }

  writeFileSync(path, String(count + 1));

  if (job.kind !== 'ended' && count + 1 < MAX_SEND_BACKS) {
    return { reason, detail: AGAIN };
  }

  const text = job.kind === 'ended' ? job.result.text : NO_ANSWER;

  return { reason, detail: `return exactly this text and nothing else:\n${ text }` };
}
