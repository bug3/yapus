import { isRecord } from '../../../hooks/shared/is-record.ts';
import type { Fields } from '../../../hooks/shared/files/read-record.ts';

// Ignore instruction and tool schema text, even when it names a verdict.
export function toolReplies(input: string): Fields[] {
  const messages: unknown = JSON.parse(input);

  if (!Array.isArray(messages)) {
    return [];
  }

  return messages.filter(isRecord).flatMap((message) => {
    if (message.type !== 'function_call_output' || !Array.isArray(message.output)) {
      return [];
    }

    return message.output.filter(isRecord).flatMap(({ text }) => {
      if (typeof text !== 'string' || !text.startsWith('{')) {
        return [];
      }

      const reply: unknown = JSON.parse(text);

      return isRecord(reply) ? [reply] : [];
    });
  });
}
