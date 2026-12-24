import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Fields } from '../../../shared/files/read-record.ts';
import { isRecord } from '../../../shared/is-record.ts';
import { validPath } from '../../session/valid-path.ts';
import type { Snapshot } from '../roles/sources.ts';

const HEADER = /^\*\*\* (Add|Update) File: (.+)$/u;

interface Edit {
  readonly path: string;
  readonly text: string;
}

function checkText(text: string, path: string, source: 'original' | 'proposed'): void {
  if (text.includes('\r')) {
    throw new Error(`${ path }: ${ source } text contains CR or CRLF; use LF line endings`);
  }

  if (text !== '' && !text.endsWith('\n')) {
    throw new Error(`${ path }: ${ source } text needs a final newline; end it with LF`);
  }

  if (text.includes('\0') || !text.isWellFormed()) {
    throw new Error(`${ path }: ${ source } text must be valid UTF-8 without NUL bytes`);
  }
}

function lines(text: string, sign: string): string[] {
  return text === '' ? [] : text.slice(0, -1).split('\n').map((line) => sign + line);
}

// The object with the files. Claude can put it in a code fence or among sentences, and those
// can hold braces, or a `files` list of their own, such as the one of a package.json.
function readFiles(answer: string): readonly Fields[] {
  for (const { index } of answer.matchAll(/\{\s*"files"\s*:/gu)) {
    const object = cutObject(answer.slice(index));

    // An object that never closes was cut off, and so is every one that opens inside it.
    if (object === '') {
      break;
    }

    const reply = parse(object);

    if (isRecord(reply) && Array.isArray(reply.files) && reply.files.length > 0
      && reply.files.every(isRecord)) {
      return reply.files;
    }
  }

  throw new Error('Expected JSON with the files Claude changed');
}

// The text from its opening brace to the one that closes it, or none when nothing does. A brace
// inside a string closes nothing, and a string that never ends takes the rest of the text.
function cutObject(text: string): string {
  let depth = 0;

  for (const { 0: token, index } of text.matchAll(/"(?:[^"\\]|\\.)*(?:"|$)|[{}]/gsu)) {
    if (token === '{') {
      depth++;
    } else if (token === '}') {
      depth--;
    }

    if (depth === 0) {
      return text.slice(0, index + 1);
    }
  }

  return '';
}

function parse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function readEdits(answer: string): readonly Edit[] {
  const seen = new Set<string>();

  return readFiles(answer).map((entry, index) => {
    if (typeof entry.path !== 'string') {
      throw new Error(`Claude file entry ${ String(index + 1) } needs a path`);
    }

    const { path, text } = entry;
    const name = JSON.stringify(path);

    if (!validPath(path) || path !== path.trim() || path.endsWith('/') || !path.isWellFormed()
      || /[\\\p{Cc}\u2028\u2029]|^[a-z]:/iu.test(path)) {
      throw new Error(`${ name }: use a canonical relative file path from the selection`);
    }

    if (seen.has(path)) {
      throw new Error(`${ name }: duplicate destination; propose each file once`);
    }

    if (typeof text !== 'string') {
      throw new Error(`${ name }: provide the complete proposed text as a string`);
    }

    seen.add(path);

    return { path, text };
  });
}

function patchFile({ path, text }: Edit, files: Snapshot['files']): string[] {
  const [original, duplicate] = files.filter((file) => file.path === path);
  const name = JSON.stringify(path);

  if (original === undefined) {
    throw new Error(`${ name }: not a selected path; propose changes only to selected files`);
  }

  if (duplicate !== undefined) {
    throw new Error(`${ name }: ambiguous selected path; select it only once`);
  }

  if (text === '') {
    throw new Error(`${ name }: proposed text is empty; provide a nonempty LF file`);
  }

  checkText(text, name, 'proposed');

  if (original.text === undefined) {
    return [`*** Add File: ${ path }`, ...lines(text, '+')];
  }

  checkText(original.text, name, 'original');

  if (original.text === text) {
    throw new Error(`${ name }: proposed text is unchanged; omit this file`);
  }

  // apply_patch can use the last empty line of an update as its newline sentinel.
  if (text === '\n' || text.endsWith('\n\n')) {
    throw new Error(`${ name }: update has a trailing blank line; end it with a single LF`);
  }

  return [`*** Update File: ${ path }`, '@@', ...lines(original.text, '-'), ...lines(text, '+')];
}

function writeEdits(edits: readonly Edit[], folder: string): void {
  mkdirSync(folder, { mode: 0o700 });

  try {
    for (const { path, text } of edits) {
      const output = join(folder, path);

      mkdirSync(dirname(output), { recursive: true, mode: 0o700 });
      writeFileSync(output, text, { flag: 'wx', mode: 0o600 });
    }
  } catch (error) {
    rmSync(folder, { recursive: true, force: true });

    throw error;
  }
}

// Validate the entire patch before creating a folder this job owns exclusively.
export function proposal(answer: string, files: Snapshot['files'], folder: string): string {
  const edits = readEdits(answer);
  const changes = edits.flatMap((edit) => patchFile(edit, files));

  writeEdits(edits, folder);

  return ['*** Begin Patch', ...changes, '*** End Patch'].join('\n');
}

// The files as Claude read them, from the files as they are and the edits of the patch that
// proposal wrote, each a whole file: one that holds exactly its proposed text gets back the
// text before the edit, or is missing again when the edit added it. Any other file stays, and so
// does each one named in kept.
export function undoProposal(
  files: Snapshot['files'], edits: readonly string[], kept: readonly string[],
): readonly object[] {
  const proposed = new Map(edits.map((edit) => {
    const [header = '', ...signed] = edit.split('\n');
    const [, kind, path = ''] = HEADER.exec(header) ?? [];

    return [path, { isNew: kind === 'Add', before: take(signed, '-'), after: take(signed, '+') }];
  }));

  return files.map((file) => {
    const edit = proposed.get(file.path);

    if (edit === undefined || edit.after !== file.text || kept.includes(file.path)) {
      return file;
    }

    return edit.isNew ? { path: file.path, missing: true } : { ...file, text: edit.before };
  });
}

function take(signed: readonly string[], sign: string): string {
  return signed.filter((line) => line.startsWith(sign)).map((line) => `${ line.slice(1) }\n`)
    .join('');
}
