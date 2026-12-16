import { join } from 'node:path';
import { parseHandover } from '../../shared/afk/parse-handover.ts';
import type { Fields } from '../../shared/files/read-record.ts';
import { writeRecord } from '../../shared/files/write-record.ts';
import { typed } from '../session/prompt-proof.ts';
import type { Hook } from '../session/read-hook.ts';
import { context } from '../session/run-hook.ts';

export const UNVERIFIED = 'Autonomia did not start. This Codex client does not attest writer '
  + 'and child isolation or billing. Do not simulate AFK. Continue only in interactive mode.';

export function checkRequest(hook: Hook): Fields | undefined {
  const { event, input, runtime } = hook;

  if (event !== 'UserPromptSubmit' || !typed(input)) {
    return undefined;
  }

  const command = input.prompt.trim().replace(/^\$(?:autonomia:)?afk\b/u, '/afk');
  const request = parseHandover(command);

  if (request === undefined) {
    return undefined;
  }

  if (request.kind === 'word') {
    writeRecord(join(runtime, 'autonomia/request.json'), {
      turn: input.turn_id, word: request.word, rest: request.rest,
    });

    return context(event, 'Use the Autonomia command with the exact user request. '
      + 'Undo replaces later human edits. A second undo restores the state it replaced.');
  }

  const message = request.kind === 'failure' ? request.detail : UNVERIFIED;

  return { systemMessage: message, ...context(event, message) };
}
