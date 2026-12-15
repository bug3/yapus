import { readFileSync } from 'node:fs';
import { getFirstLine } from '../../shared/get-first-line.ts';

type Template =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'failure'; readonly detail: string };

// A placeholder of a text a hook fills in: a name of lowercase letters and
// hyphens in braces.
export const PLACEHOLDER = /\{[a-z-]+\}/gu;

// The text of the file at path as written, or why it cannot be read.
export function readTemplate(path: string): Template {
  try {
    return { kind: 'text', text: readFileSync(path, 'utf8') };
  } catch (error) {
    return { kind: 'failure', detail: `cannot read ${ path }: ${ getFirstLine(error) }` };
  }
}
