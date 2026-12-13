import {
  readCommand,
  type Command,
} from '../../../../../../../hooks/claude/autonomia/afk/guard/bash/read-command.ts';
import {
  splitCommands,
} from '../../../../../../../hooks/claude/shared/gates/gh/shell/split-commands.ts';

// The program the first simple command of a Bash line runs; a line that
// cannot be split or names no program throws.
export function readLineCommand(line: string): Command {
  const split = splitCommands(line);

  if ('failure' in split) {
    throw new Error(`${ line }: ${ split.failure }`);
  }

  const command = readCommand(split.commands[0] ?? []);

  if (command === undefined) {
    throw new Error(`${ line }: no program`);
  }

  return command;
}
