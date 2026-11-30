import { basename } from 'node:path';
import type { Word } from '../../../../gates/gh/shell/split-commands.ts';

// A program a simple command runs, named without its directory (`git` for
// `/usr/bin/git`), with the words after it.
export interface Command {
  readonly name: string;
  readonly args: readonly Word[];
}

// A subcommand with the option words before it, which belong to its program.
export interface Subcommand extends Command {
  readonly lead: readonly Word[];
}

// The options of git before its subcommand that take the next word as value.
export const GIT_VALUED_OPTIONS: readonly string[] = [
  '-C', '-c', '--git-dir', '--work-tree', '--namespace', '--config-env', '--super-prefix',
];

// The options of docker before its subcommand that take the next word as value.
export const DOCKER_VALUED_OPTIONS: readonly string[] = [
  '-H', '--host', '-c', '--context', '--config', '-l', '--log-level',
];

// The directory a command runs in, as a word.
export const CURRENT_DIRECTORY: Word = { text: '.', isLiteral: true };

const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/u;
const END_OF_OPTIONS = '--';
const OPTION_MARK = '-';
const LONG_VALUE_MARK = '=';
// Shell keywords that may stand before the program word.
const KEYWORDS: readonly string[] = [
  '!', '{', 'if', 'elif', 'then', 'else', 'while', 'until', 'do',
];
// Words that run the program after them, each with its options that take the
// next word as value.
const PREFIXES: ReadonlyMap<string, readonly string[]> = new Map([
  ['sudo', ['-u', '-g', '-C', '-h', '-p', '-r', '-t', '-D', '-R', '-T', '-U']],
  ['env', ['-u', '-C', '-S', '-P']],
  ['time', []],
  ['nohup', []],
  ['command', []],
  ['exec', ['-a']],
  ['nice', ['-n']],
]);

// The program a command runs, after the `NAME=value` words, the shell
// keywords and the prefix words (`sudo`, `env`, `time`, `nohup`, `command`,
// `exec`, `nice`) with their options, or undefined when no word is left. The
// program is named by the last name of its word, literal or not, so
// `~/bin/git` reads as git.
export function readCommand(words: readonly Word[]): Command | undefined {
  let index = 0;

  while (index < words.length) {
    const text = words[index]?.text ?? '';
    const valued = PREFIXES.get(text);

    if (ASSIGNMENT.test(text) || KEYWORDS.includes(text)) {
      index += 1;
    } else if (valued === undefined) {
      break;
    } else {
      index = skipOptions(words, index + 1, valued);
    }
  }

  const program = words[index];

  return program === undefined
    ? undefined
    : { name: basename(program.text), args: words.slice(index + 1) };
}

// The first word after the options of the command, read as a subcommand, or
// undefined when there is none; `valued` names the options before it that
// take the next word as value.
export function readSubcommand(
  command: Command,
  valued: readonly string[],
): Subcommand | undefined {
  const index = skipOptions(command.args, 0, valued);
  const word = command.args[index];

  return word === undefined
    ? undefined
    : { name: word.text, args: command.args.slice(index + 1), lead: command.args.slice(0, index) };
}

// The words that are not options: those after `--`, `-` alone, and every
// other word not starting with `-` that is not the value of an option
// `valued` names.
export function readOperands(args: readonly Word[], valued: readonly string[]): readonly Word[] {
  const operands: Word[] = [];
  let isAfterOptions = false;
  let index = 0;

  while (index < args.length) {
    const word = args[index];

    index += 1;

    if (word === undefined) {
      break;
    }

    if (isAfterOptions || !isOption(word.text)) {
      operands.push(word);
    } else if (word.text === END_OF_OPTIONS) {
      isAfterOptions = true;
    } else if (valued.includes(word.text)) {
      index += 1;
    }
  }

  return operands;
}

// The value of the last of the named options: the word after `-X` or
// `--request`, the text after `--request=`, or the text joined to a short
// name (`-XPOST`); undefined when none of them is given.
export function readOptionValue(
  args: readonly Word[],
  names: readonly string[],
): Word | undefined {
  let value: Word | undefined;

  args.forEach((word, index) => {
    for (const name of names) {
      const isLong = name.startsWith(`${ OPTION_MARK }${ OPTION_MARK }`);
      const joined = isLong ? `${ name }${ LONG_VALUE_MARK }` : name;

      if (word.text === name) {
        value = args[index + 1];
      } else if (word.text.startsWith(joined)) {
        value = { text: word.text.slice(joined.length), isLiteral: word.isLiteral };
      }
    }
  });

  return value;
}

// Whether a word is an option word: it starts with `-` and is not `-` alone.
export function isOption(text: string): boolean {
  return text.startsWith(OPTION_MARK) && text !== OPTION_MARK;
}

// Whether a word holds short options, `-sX`: an option word that is not a
// long option and not `--`.
export function isShortOptions(text: string): boolean {
  return isOption(text) && !text.startsWith(END_OF_OPTIONS);
}

function skipOptions(words: readonly Word[], start: number, valued: readonly string[]): number {
  let index = start;

  while (index < words.length) {
    const text = words[index]?.text ?? '';

    if (!isOption(text)) {
      break;
    }

    index += valued.includes(text) ? 2 : 1;

    if (text === END_OF_OPTIONS) {
      break;
    }
  }

  return index;
}
