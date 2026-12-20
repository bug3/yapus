import { resolve } from 'node:path';
import type { Fields } from '../../../../shared/files/read-record.ts';
import { isRecord } from '../../../../shared/is-record.ts';
import { patchFiles } from '../../../session/patch-files.ts';

// A Codex tool call as the calls Claude Code's afk door judges, or a patch
// whose paths cannot be read.
export type DoorCalls =
  | { readonly kind: 'calls'; readonly calls: readonly Fields[] }
  | { readonly kind: 'unreadable' };

const PATCH = 'apply_patch';
const WRITE = 'Write';
const QUESTION = 'AskUserQuestion';
// Codex's tools that ask the person, which Claude Code's door knows as its
// question tool.
const QUESTION_TOOLS: readonly string[] = ['request_user_input', 'request_user_input_async'];

// The hook input of a Codex PreToolUse or PermissionRequest as the stdin of
// each call the door judges: a patch as one Write of each path it adds,
// updates, deletes or moves from or to, resolved against the call's cwd as
// the patch tool resolves it, or unreadable when it names none; a question
// tool as AskUserQuestion with the same input; any other tool, Bash among
// them, as it is.
export function toDoorCalls(input: Fields): DoorCalls {
  const tool = input.tool_name;
  const toolInput = isRecord(input.tool_input) ? input.tool_input : {};

  if (tool === PATCH) {
    const { command } = toolInput;
    const files = typeof command === 'string' ? patchFiles(command) : [];
    const cwd = typeof input.cwd === 'string' ? input.cwd : '';
    const paths = [...new Set(files.flatMap(({ before, after }) => [before, after])
      .map((path) => resolve(cwd, path)))];
    const calls = paths.map((path) => ({
      ...input, tool_name: WRITE, tool_input: { file_path: path },
    }));

    return calls.length === 0 ? { kind: 'unreadable' } : { kind: 'calls', calls };
  }

  const isQuestion = QUESTION_TOOLS.some((name) => name === tool);

  return { kind: 'calls', calls: [isQuestion ? { ...input, tool_name: QUESTION } : input] };
}
