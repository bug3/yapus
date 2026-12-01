import { join } from 'node:path';
import { quoteWord } from './quote-word.ts';

// The runner the plugin's hook commands call, beside the hook tree.
export const RUN_SH = join(import.meta.dirname, '..', '..', 'run.sh');

// The command line that runs the program, its path below the hook tree,
// through the runner with the words after it, each quoted for the shell.
export function formatRunCommand(program: string, words: readonly string[]): string {
  return ['bash', RUN_SH, program, ...words].map(quoteWord).join(' ');
}
