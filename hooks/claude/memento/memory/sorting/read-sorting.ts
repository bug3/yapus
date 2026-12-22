import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getFirstLine } from '../../../../shared/get-first-line.ts';

const SORTING_PATH = join(import.meta.dirname, 'sorting.md');

const MEMORY_PATH_PLACEHOLDER = '<mem path>';
const PERSON_RULES_PLACEHOLDER = '<person rules>';

// What stands for the person's rules when getPersonRules gives none, where no
// move into them can be checked.
const UNKNOWN_PERSON_RULES = 'an unknown directory: leave the source in place until HOME is an '
  + 'absolute path, and CLAUDE_CONFIG_DIR too when it is set';

// The project's memory directory, and the person's rules directory, undefined
// when getPersonRules gives none.
export interface SortingPaths {
  readonly memory: string;
  readonly personRules: string | undefined;
}

export type Sorting =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'failure'; readonly detail: string };

// The order a fact or a lesson is sorted by, from the file at textPath, with
// the paths in the places of their placeholders and without the newline that
// ends the file, or why it cannot be read.
export function readSorting(paths: SortingPaths, textPath = SORTING_PATH): Sorting {
  let text: string;

  try {
    text = readFileSync(textPath, 'utf8');
  } catch (error) {
    return { kind: 'failure', detail: `cannot read ${ textPath }: ${ getFirstLine(error) }` };
  }

  const personRules = paths.personRules ?? UNKNOWN_PERSON_RULES;

  // Functions, since a replacement string would read a `$` of a path as a
  // pattern.
  return {
    kind: 'text',
    text: text
      .trimEnd()
      .replaceAll(MEMORY_PATH_PLACEHOLDER, () => paths.memory)
      .replaceAll(PERSON_RULES_PLACEHOLDER, () => personRules),
  };
}
