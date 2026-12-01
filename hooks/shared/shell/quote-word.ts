// A word the shell reads as itself, with no quoting.
const PLAIN_WORD = /^[\w./-]+$/u;

// The word as the shell reads it back whole: as it is when it is plain,
// else in single quotes, each single quote in it closed, escaped and
// reopened.
export function quoteWord(word: string): string {
  return PLAIN_WORD.test(word) ? word : `'${ word.replaceAll("'", "'\\''") }'`;
}
