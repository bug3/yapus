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
const SHELL = 'Bash';
const WRITE = 'Write';
const QUESTION = 'AskUserQuestion';
// Codex's tools that ask the person, which Claude Code's door knows as its
// question tool.
const QUESTION_TOOLS: readonly string[] = ['request_user_input', 'request_user_input_async'];
// Codex 0.179.0 takes an indented line, a line with spaces after it and a
// path with spaces after it as a patch header, which patchFiles reads as no
// header or as another path: a line that starts with this once trimmed must
// be one of the forms below, as written.
const MARK = '*** ';
// Codex trims U+0085 as a space too, which JavaScript's trim and \s leave.
const EDGE_SPACES = /^[\s\u0085]+|[\s\u0085]+$/gu;
const PLAIN_LINES: readonly string[] = ['*** Begin Patch', '*** End Patch', '*** End of File'];
const PATH_LINE
  = /^\*\*\* (Add File|Update File|Delete File|Move to): [^\s\u0085](?:.*[^\s\u0085])?$/u;
const HEADERS: readonly string[] = ['Add File', 'Update File', 'Delete File'];
const MOVE = 'Move to';
// patchFiles reads a move only on the line right after its header.
const UPDATE = '*** Update File: ';

// The hook input of a Codex PreToolUse or PermissionRequest as the stdin of
// each call the door judges: a patch as one Write of each path it adds,
// updates, deletes or moves from or to, resolved against the call's cwd as
// the patch tool resolves it, or unreadable when it names none or is not
// written in the strict forms whose file headers patchFiles reads all of; a
// question tool as AskUserQuestion with question text and option labels; any other tool, Bash
// among them, as it is.
export function toDoorCalls(input: Fields): DoorCalls {
  const tool = input.tool_name;
  const toolInput = isRecord(input.tool_input) ? input.tool_input : {};

  if (tool === PATCH) {
    const { command } = toolInput;
    const files = typeof command === 'string' ? patchFiles(command) : [];
    const headers = typeof command === 'string' ? countStrictHeaders(command) : undefined;
    const cwd = typeof input.cwd === 'string' ? input.cwd : '';
    const paths = [...new Set(files.flatMap(({ before, after }) => [before, after])
      .map((path) => resolve(cwd, path)))];
    const calls = paths.map((path) => ({
      ...input, tool_name: WRITE, tool_input: { file_path: path },
    }));

    // patchFiles reads every strict header or none today; the count still
    // refuses a patch if a later patchFiles reads only some of them.
    return calls.length === 0 || headers !== files.length
      ? { kind: 'unreadable' } : { kind: 'calls', calls };
  }

  // A shell call runs in its own workdir, where the guard reads its paths.
  if (tool === SHELL && typeof toolInput.workdir === 'string') {
    const cwd = resolve(typeof input.cwd === 'string' ? input.cwd : '', toolInput.workdir);

    return { kind: 'calls', calls: [{ ...input, cwd }] };
  }

  if (!QUESTION_TOOLS.some((name) => name === tool)) {
    return { kind: 'calls', calls: [input] };
  }

  const { questions } = toolInput;
  const normalized = Array.isArray(questions)
    ? { ...toolInput, questions: questions.filter(isRecord).map(normalizeQuestion) } : toolInput;

  return { kind: 'calls', calls: [{ ...input, tool_name: QUESTION, tool_input: normalized }] };
}

function normalizeQuestion(asked: Fields): Fields {
  const { options } = asked;

  return {
    ...asked, question: asked.question ?? asked.title,
    options: Array.isArray(options)
      ? options.map((option: unknown) => typeof option === 'string' ? { label: option } : option)
      : [],
  };
}

// The count of Add, Update and Delete File lines in a patch, or undefined
// when a line that starts with *** once trimmed is not one of the strict
// forms or a Move to line does not follow an Update File line.
function countStrictHeaders(command: string): number | undefined {
  const lines = command.replaceAll('\r\n', '\n').split('\n');
  const marked = lines.flatMap((line, index) => line.replace(EDGE_SPACES, '').startsWith(MARK)
    ? [{ form: readForm(line), above: lines[index - 1] ?? '' }] : []);
  const isStrict = marked.every(({ form, above }) => form !== undefined
    && (form !== MOVE || above.startsWith(UPDATE)));

  return isStrict
    ? marked.filter(({ form }) => HEADERS.some((header) => header === form)).length
    : undefined;
}

// The line itself when it is a plain line, the kind of a path line, or
// undefined when it is neither as written.
function readForm(line: string): string | undefined {
  return PLAIN_LINES.includes(line) ? line : PATH_LINE.exec(line)?.[1];
}
