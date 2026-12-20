import type { Fields } from '../../../shared/files/read-record.ts';
import { isRecord } from '../../../shared/is-record.ts';
import type { Hook } from '../../session/read-hook.ts';
import { answerDoor } from './door/answer-door.ts';
import { answerPrompt } from './prompt/answer-prompt.ts';
import { answerRecall } from './recall/answer-recall.ts';
import { answerStop } from './stop/answer-stop.ts';
import { toCodexWords } from './to-codex-words.ts';

// The keys whose text a Claude Code afk program's answer hands to the person
// or the model, at its top or in the objects of TEXT_HOLDERS; any other
// object, such as updatedInput, carries input, which stays as it is.
const TEXT_KEYS: ReadonlySet<string> = new Set([
  'reason', 'stopReason', 'systemMessage', 'additionalContext', 'permissionDecisionReason',
  'message',
]);
const TEXT_HOLDERS: ReadonlySet<string> = new Set(['hookSpecificOutput', 'decision']);

// Autonomia's answer to a Codex hook, from the adapter of its event: the door
// for a tool call and an approval, the stop, the recall after a compaction
// and the typed prompt, which words its own texts. The texts the door, the
// stop and the recall pass on from Claude Code's programs read /afk as
// $autonomia:afk. Any other event gets no answer.
export async function answerHook(hook: Hook): Promise<Fields | undefined> {
  switch (hook.event) {
    case 'PreToolUse':
    case 'PermissionRequest':
      return withCodexWords(answerDoor(hook));
    case 'Stop':
      return withCodexWords(answerStop(hook));
    case 'SessionStart':
      return withCodexWords(answerRecall(hook));
    case 'UserPromptSubmit':
      return answerPrompt(hook);
    default:
      return undefined;
  }
}

function withCodexWords(answer: Fields | undefined): Fields | undefined {
  return answer === undefined ? undefined : rewordFields(answer);
}

function rewordFields(fields: Fields): Fields {
  return Object.fromEntries(Object.entries(fields).map(([key, value]) => {
    if (typeof value === 'string' && TEXT_KEYS.has(key)) {
      return [key, toCodexWords(value)];
    }

    return [key, isRecord(value) && TEXT_HOLDERS.has(key) ? rewordFields(value) : value];
  }));
}
