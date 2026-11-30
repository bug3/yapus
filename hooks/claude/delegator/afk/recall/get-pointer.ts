import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getFirstLine } from '../../../../shared/get-first-line.ts';

export const POINTER_PATH = join(import.meta.dirname, 'pointer.md');

// The run text the start of a run prints, which the pointer names.
export const RUN_TEXT_PATH = join(import.meta.dirname, '..', 'command', 'run.md');

export const RUN_TEXT_PLACEHOLDER = '{run-text}';

export const RUN_DIRECTORY_PLACEHOLDER = '{run-directory}';

// The most characters the pointer adds, so the policy and the recall beside
// it at the same compaction stay under Claude Code's cap on added context.
export const MAX_CHARACTERS = 400;

export type Pointer =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'failure'; readonly detail: string };

// The one line of the pointer file at path with the run text's path and the
// run directory, relative to the project root, in place of their
// placeholders, or why it cannot be used: an unreadable file, a file that is
// not one line holding each placeholder once, or a pointer over
// MAX_CHARACTERS. A relative run directory has the same length in every
// project, so only the plugin's own path can push the pointer over.
export function getPointer(path: string, runDirectory: string): Pointer {
  let text: string;

  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    return { kind: 'failure', detail: `cannot read ${ path }: ${ getFirstLine(error) }` };
  }

  const [line = '', ...rest] = text.split('\n');
  const isLine = rest.join('') === ''
    && holdsOnce(line, RUN_TEXT_PLACEHOLDER) && holdsOnce(line, RUN_DIRECTORY_PLACEHOLDER);

  if (!isLine) {
    const placeholders = `${ RUN_TEXT_PLACEHOLDER } and ${ RUN_DIRECTORY_PLACEHOLDER }`;

    return { kind: 'failure', detail: `${ path } does not hold one line with ${ placeholders }` };
  }

  const pointer = line
    .replace(RUN_TEXT_PLACEHOLDER, () => RUN_TEXT_PATH)
    .replace(RUN_DIRECTORY_PLACEHOLDER, () => runDirectory);

  if (pointer.length > MAX_CHARACTERS) {
    const count = `${ String(pointer.length) } characters, over ${ String(MAX_CHARACTERS) }`;

    const step = `install the plugin under a shorter path than ${ RUN_TEXT_PATH }`;

    return { kind: 'failure', detail: `the pointer has ${ count }; ${ step }` };
  }

  return { kind: 'text', text: pointer };
}

function holdsOnce(line: string, placeholder: string): boolean {
  return line.split(placeholder).length === 2;
}
