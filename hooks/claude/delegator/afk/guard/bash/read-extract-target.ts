import type { Word } from '../../../../shared/gates/gh/shell/split-commands.ts';
import {
  CURRENT_DIRECTORY,
  isShortOptions,
  readOptionValue,
  type Command,
} from './read-command.ts';

const TAR_PROGRAMS: readonly string[] = ['tar', 'gtar', 'bsdtar'];
const TAR_EXTRACT_OPTIONS: readonly string[] = ['--extract', '--get'];
const TAR_DIRECTORY_OPTIONS: readonly string[] = ['-C', '--directory'];
// The letters of the first tar word written without a dash: `xzf`.
const TAR_OLD_STYLE = /^[A-Za-z]+$/u;
const TAR_EXTRACT_LETTER = 'x';
// The short options of tar and unzip that take the rest of their word as
// value, so the letters after one are no options.
const TAR_VALUED_LETTERS = 'fCTXbKNgLVH';
const UNZIP_VALUED_LETTERS = 'dxP';
const UNZIP = 'unzip';
const UNZIP_DIRECTORY_OPTIONS: readonly string[] = ['-d'];
// The unzip options that write no file over another: never overwrite, list,
// test, print to stdout, list verbosely, show the comment, zipinfo mode.
const UNZIP_SAFE_LETTERS = 'nltpcvzZ';

// The directory a tar -x or an unzip extracts into, as written: the word of
// -C or -d, or `.`; undefined for an unzip with -n or one that only lists,
// tests or prints, and for any other command.
export function readExtractTarget(command: Command): Word | undefined {
  const { name, args } = command;

  if (TAR_PROGRAMS.includes(name)) {
    return isTarExtract(args)
      ? readOptionValue(args, TAR_DIRECTORY_OPTIONS) ?? CURRENT_DIRECTORY
      : undefined;
  }

  const isSafe = args.some(({ text }) => holdsLetter(
    text,
    UNZIP_SAFE_LETTERS,
    UNZIP_VALUED_LETTERS,
  ));

  if (name !== UNZIP || isSafe) {
    return undefined;
  }

  return readOptionValue(args, UNZIP_DIRECTORY_OPTIONS) ?? CURRENT_DIRECTORY;
}

function isTarExtract(args: readonly Word[]): boolean {
  const [first] = args;
  const isOldStyle = first !== undefined && TAR_OLD_STYLE.test(first.text)
    && first.text.includes(TAR_EXTRACT_LETTER);

  return isOldStyle || args.some(({ text }) => TAR_EXTRACT_OPTIONS.includes(text)
    || holdsLetter(text, TAR_EXTRACT_LETTER, TAR_VALUED_LETTERS));
}

// Whether a word of short options holds one of the letters up to the first
// letter of an option that takes a value: `-xzf` holds `x`, `-C/tmp/x` does
// not.
function holdsLetter(text: string, letters: string, valuedLetters: string): boolean {
  if (!isShortOptions(text)) {
    return false;
  }

  const options = text.slice(1);
  const valued = options.search(new RegExp(`[${ valuedLetters }]`, 'u'));
  const read = options.slice(0, valued < 0 ? options.length : valued + 1);

  return new RegExp(`[${ letters }]`, 'u').test(read);
}
