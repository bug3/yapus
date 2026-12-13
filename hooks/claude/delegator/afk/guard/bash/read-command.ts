import { basename } from 'node:path';
import type { Word } from '../../../../shared/gates/gh/shell/split-commands.ts';

// A program a simple command runs, named without its directory (`git` for
// `/usr/bin/git`), with the words after it.
export interface Command {
  readonly name: string;
  readonly args: readonly Word[];
}

// An option a wrapper's reader does not know, before the command it runs.
export interface UnknownOption {
  readonly unknown: Word;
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

// A word that runs the program after it: its options that take the next word
// as value, and the operands it reads before the program (the duration of
// `timeout 60 git push`).
interface Prefix {
  readonly valued: readonly string[];
  readonly operands: number;
}

const PREFIXES: ReadonlyMap<string, Prefix> = new Map([
  [
    'sudo',
    { valued: ['-u', '-g', '-C', '-h', '-p', '-r', '-t', '-D', '-R', '-T', '-U'], operands: 0 },
  ],
  ['doas', { valued: ['-u', '-C'], operands: 0 }],
  ['env', { valued: ['-u', '-C', '-S', '-P'], operands: 0 }],
  ['time', { valued: [], operands: 0 }],
  ['nohup', { valued: [], operands: 0 }],
  ['command', { valued: [], operands: 0 }],
  ['exec', { valued: ['-a'], operands: 0 }],
  ['nice', { valued: ['-n'], operands: 0 }],
  ['ionice', { valued: ['-c', '-n', '-p'], operands: 0 }],
  ['stdbuf', { valued: ['-i', '-o', '-e'], operands: 0 }],
  ['caffeinate', { valued: ['-t', '-w'], operands: 0 }],
  ['timeout', { valued: ['-s', '--signal', '-k', '--kill-after'], operands: 1 }],
  ['gtimeout', { valued: ['-s', '--signal', '-k', '--kill-after'], operands: 1 }],
]);
// The options of the shells and of xargs below are read by one rule: an
// option the guard does not know ends the reading as an unknown option, and
// the caller refuses with the retry for a word it cannot tell, since what the
// option takes, and so where the command starts, cannot be told with
// confidence.
const SHELLS: readonly string[] = ['bash', 'sh', 'zsh'];
// A word shaped like a shell option, a bare `-` or `+` aside.
const SHELL_OPTION_SHAPE = /^[-+]./u;
// A word of short shell options (`-lc`, `+x`), one that holds `o` or `O`,
// which takes the next word as value (`-o pipefail`, `-euo pipefail`), one
// that holds `c` (`-c`, `-lc`, `-ec`), and the long options the guard knows,
// alone and with a value.
const SHELL_SHORT_OPTIONS = /^[-+][A-Za-z]+$/u;
const SHELL_VALUED_SHORT_OPTIONS = /^[-+][A-Za-z]*[oO][A-Za-z]*$/u;
const SHELL_COMMAND_OPTION = /^-[A-Za-z]*c/u;
const SHELL_LONG_OPTIONS: readonly string[] = [
  '--login', '--noprofile', '--norc', '--posix', '--restricted', '--verbose', '--noediting',
  '--debugger', '--protected', '--version', '--help',
];
const SHELL_LONG_VALUED_OPTIONS: readonly string[] = ['--rcfile', '--init-file'];
const XARGS = 'xargs';
// The short options of xargs: flags, ones that take the rest of the word or
// the next word as value, and ones whose value can only be joined (`-i{}`).
const XARGS_FLAG_LETTERS = '0rtpxo';
const XARGS_VALUED_LETTERS = 'ILnPsdEaJRS';
const XARGS_JOINED_LETTERS = 'eil';
const XARGS_LONG_OPTIONS: readonly string[] = [
  '--null', '--no-run-if-empty', '--verbose', '--interactive', '--exit', '--open-tty',
  '--show-limits',
];
const XARGS_LONG_VALUED_OPTIONS: readonly string[] = [
  '--arg-file', '--delimiter', '--max-args', '--max-procs', '--max-chars',
  '--process-slot-var',
];
// The long options of xargs whose value can only follow `=` (`--replace=R`).
const XARGS_LONG_JOINED_OPTIONS: readonly string[] = ['--replace', '--eof', '--max-lines'];

// The program a command runs, after the `NAME=value` words, the shell
// keywords and the prefix words (`sudo`, `env`, `time`, `timeout 60`, `nice`
// and their like) with their options and operands, or undefined when no word
// is left. The program is named by the last name of its word, literal or not,
// so `~/bin/git` reads as git.
export function readCommand(words: readonly Word[]): Command | undefined {
  let index = 0;

  while (index < words.length) {
    const text = words[index]?.text ?? '';
    const prefix = PREFIXES.get(text);

    if (ASSIGNMENT.test(text) || KEYWORDS.includes(text)) {
      index += 1;
    } else if (prefix === undefined) {
      break;
    } else {
      index = skipOptions(words, index + 1, prefix.valued) + prefix.operands;
    }
  }

  const program = words[index];

  return program === undefined
    ? undefined
    : { name: basename(program.text), args: words.slice(index + 1) };
}

// The command string of `bash -c`, `sh -c` or `zsh -c`: the first word after
// the shell's options when one of them holds `c`; an unknown option before
// it; undefined for any other command and for a shell that runs a file or
// reads its input.
export function readShellString(command: Command): Word | UnknownOption | undefined {
  if (!SHELLS.includes(command.name)) {
    return undefined;
  }

  let isCommandString = false;
  let index = 0;

  while (index < command.args.length) {
    const word = command.args[index] ?? CURRENT_DIRECTORY;
    const [name = ''] = word.text.split(LONG_VALUE_MARK);
    const step = readShellOption(word.text, name);

    if (step === undefined) {
      return { unknown: word };
    }

    if (step === 0) {
      index += word.text === END_OF_OPTIONS ? 1 : 0;
      break;
    }

    isCommandString ||= SHELL_COMMAND_OPTION.test(word.text);
    index += step;
  }

  return isCommandString ? command.args[index] : undefined;
}

// The words of the command xargs runs, after its options, or an unknown
// option before it; undefined for any other command. xargs adds the operands
// it reads from its input.
export function readXargsCommand(command: Command): readonly Word[] | UnknownOption | undefined {
  if (command.name !== XARGS) {
    return undefined;
  }

  let index = 0;

  while (index < command.args.length) {
    const word = command.args[index] ?? CURRENT_DIRECTORY;
    const step = readXargsOption(word.text);

    if (step === undefined) {
      return { unknown: word };
    }

    if (step === 0) {
      index += word.text === END_OF_OPTIONS ? 1 : 0;
      break;
    }

    index += step;
  }

  return command.args.slice(index);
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

// How many words a shell option takes up, itself included: 0 for the first
// word that is no option, undefined for an option the guard does not know.
function readShellOption(text: string, name: string): number | undefined {
  if (!SHELL_OPTION_SHAPE.test(text) || text === END_OF_OPTIONS) {
    return 0;
  }

  if (SHELL_VALUED_SHORT_OPTIONS.test(text) || SHELL_LONG_VALUED_OPTIONS.includes(text)) {
    return 2;
  }

  const isKnownLong = SHELL_LONG_OPTIONS.includes(text)
    || (SHELL_LONG_VALUED_OPTIONS.includes(name) && text.includes(LONG_VALUE_MARK));

  return SHELL_SHORT_OPTIONS.test(text) || isKnownLong ? 1 : undefined;
}

// How many words an xargs option takes up, itself included: 0 for the first
// word that is no option, undefined for an option the guard does not know.
function readXargsOption(text: string): number | undefined {
  if (!isOption(text) || text === END_OF_OPTIONS) {
    return 0;
  }

  if (text.startsWith(END_OF_OPTIONS)) {
    const [name = ''] = text.split(LONG_VALUE_MARK);

    if (XARGS_LONG_OPTIONS.includes(text) || XARGS_LONG_JOINED_OPTIONS.includes(name)) {
      return 1;
    }

    if (XARGS_LONG_VALUED_OPTIONS.includes(name)) {
      return text.includes(LONG_VALUE_MARK) ? 1 : 2;
    }

    return undefined;
  }

  return readXargsLetters(text.slice(1));
}

// How many words a word of xargs short options takes up, or undefined when a
// letter is none the guard knows.
function readXargsLetters(letters: string): number | undefined {
  for (let position = 0; position < letters.length; position += 1) {
    const letter = letters.charAt(position);
    const isLast = position === letters.length - 1;

    if (XARGS_VALUED_LETTERS.includes(letter)) {
      return isLast ? 2 : 1;
    }

    if (XARGS_JOINED_LETTERS.includes(letter)) {
      return 1;
    }

    if (!XARGS_FLAG_LETTERS.includes(letter)) {
      return undefined;
    }
  }

  return 1;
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
