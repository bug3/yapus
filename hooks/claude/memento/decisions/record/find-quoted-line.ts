import type { LoggedPrompt } from '../../recall/format-recall.ts';
import { readPrompts } from '../../recall/read-prompts.ts';
import { findSessionFile } from '../../../../shared/sessions/find-session-file.ts';

// The time of the line that holds the quote, or why none does.
export type QuotedLine =
  | { readonly kind: 'line'; readonly time: string }
  | { readonly kind: 'failure'; readonly detail: string };

const NO_LOG = 'this session has no prompt log, which a session switched off does not keep; '
  + 'record nothing the person did not type here';

// The newest line the person typed in the session, as the project's prompt
// log holds it, that holds the quote as a contiguous part, every Unicode space
// separator on both sides read as a plain space, and has a time that can be
// read, and that line's time; with no prompt log or no such line, why.
// A line is one logged prompt, its line breaks included. Reads the prompt
// log; writes nothing.
export function findQuotedLine(
  projectRoot: string,
  sessionId: string,
  quote: string,
): QuotedLine {
  const found = findSessionFile(projectRoot, sessionId);

  if (found.kind === 'failure') {
    return found;
  }

  if (found.kind === 'missing') {
    return { kind: 'failure', detail: NO_LOG };
  }

  const read = readPrompts(found.path);

  switch (read.kind) {
    case 'failure':
      return read;
    case 'missing':
      return { kind: 'failure', detail: NO_LOG };
    case 'prompts':
      return getLine(read.prompts, quote);
  }
}

function getLine(prompts: readonly LoggedPrompt[], quote: string): QuotedLine {
  // A row keeps the line's time, and the record drops a row whose time it
  // cannot read, so a line of such a time is not one the person can be quoted
  // from.
  const wanted = toPlainSpaces(quote);
  const line = prompts.findLast((logged) => !Number.isNaN(Date.parse(logged.time))
    && toPlainSpaces(logged.prompt).includes(wanted));

  return line === undefined
    ? {
      kind: 'failure',
      detail: `no line the person typed in this session holds the quote ${
        JSON.stringify(quote) }; quote the person's words as typed`,
    }
    : { kind: 'line', time: line.time };
}

// The text with every Unicode space separator, such as the no-break space a
// keyboard may type, read as a plain space, so a quote copied with plain
// spaces matches the line as typed.
function toPlainSpaces(text: string): string {
  return text.replaceAll(/\p{Zs}/gu, ' ');
}
