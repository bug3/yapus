import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { Fields } from '../../shared/files/read-record.ts';

const AUTOMATIC = /^\s*<(?:hook_prompt|task-notification|subagent|environment_context|turn_aborted|system-reminder|send_user_message_question_reply)\b/iu;

export function typed(input: Fields): input is Fields & { prompt: string } {
  return typeof input.prompt === 'string' && input.prompt.trim() !== ''
    && typeof input.turn_id === 'string' && input.turn_id !== ''
    && input.agent_id === undefined && input.agent_type === undefined
    && input.parent_thread_id === undefined && input.is_automatic !== true
    && !AUTOMATIC.test(input.prompt);
}

export function logId(session: string): string {
  return `codex-${ session }`;
}

export function promptProof(runtime: string, time: string, text: string): string {
  const digest = createHash('sha256').update(JSON.stringify([time, text])).digest('hex');

  return join(runtime, 'memento/proof', digest);
}

export function witnessed(runtime: string, time: string, text: string): boolean {
  return existsSync(promptProof(runtime, time, text));
}
