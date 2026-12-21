import type { Word } from '../../../../../shared/gh/shell/split-commands.ts';
import {
  CURRENT_DIRECTORY,
  isOption,
  readOperands,
  readOptionValue,
  type Command,
} from './read-command.ts';

// A path a command writes, as written: one whose entry it removes or
// replaces, a link itself included; one it overwrites, appends to or creates,
// through a link to the file the link points at; one touch or mkdir makes or
// touches, which changes no file's text, through a link too; the start of a
// find -delete, under which it removes; or the target of a copy, move or link,
// which is the path itself or, when it is a directory, each source's name
// inside it, a copy writing through a link and a move, a link or an install
// replacing it.
export type PathWrite =
  | { readonly kind: 'replace'; readonly word: Word }
  | { readonly kind: 'overwrite'; readonly word: Word }
  | { readonly kind: 'append'; readonly word: Word }
  | { readonly kind: 'create'; readonly word: Word }
  | { readonly kind: 'search'; readonly word: Word }
  | {
    readonly kind: 'target';
    readonly word: Word;
    readonly sources: readonly Word[];
    readonly isThroughLinks: boolean;
  };

// The command a find runs for the files it finds (`-exec rm {} +`), and
// whether it runs it in each file's directory (`-execdir`).
export interface FindExec {
  readonly words: readonly Word[];
  readonly isInFileDirectory: boolean;
}

const NONE: readonly PathWrite[] = [];
const REMOVERS: readonly string[] = ['rm', 'rmdir', 'unlink'];
const TARGET_DIRECTORY_OPTIONS: readonly string[] = ['-t', '--target-directory'];
const COPY_VALUED_OPTIONS: readonly string[] = [...TARGET_DIRECTORY_OPTIONS, '-S', '--suffix'];
const INSTALL_VALUED_OPTIONS: readonly string[] = [
  ...COPY_VALUED_OPTIONS, '-m', '--mode', '-o', '--owner', '-g', '--group', '-B', '-f',
];
const INSTALL_DIRECTORY_OPTIONS: readonly string[] = ['-d', '--directory'];
const TRUNCATE_VALUED_OPTIONS: readonly string[] = ['-s', '--size', '-r', '--reference'];
const TOUCH_VALUED_OPTIONS: readonly string[] = [
  '-A', '-d', '--date', '-r', '--reference', '-t',
];
const MKDIR_VALUED_OPTIONS: readonly string[] = ['-m', '--mode'];
const SED_VALUED_OPTIONS: readonly string[] = [
  '-e', '--expression', '-f', '--file', '-l', '--line-length',
];
const SED_SCRIPT_OPTIONS: readonly string[] = ['-e', '--expression', '-f', '--file'];
// `-i`, `-i.bak`, `-Ei`, BSD sed's `-I`, `--in-place`, `--in-place=.bak`.
const SED_IN_PLACE = /^(?:-[Enrsuz]*[iI]|--in-place(?:=|$))/u;
const SED_SHORT_IN_PLACE: readonly string[] = ['-i', '-I'];
const TEE_APPEND = /^(?:-[a-z]*a[a-z]*|--append)$/u;
const LINK_FORCE = /^(?:-[a-zA-Z]*f[a-zA-Z]*|--force)$/u;
const DD_OUTPUT = 'of=';
// Bash expands a tilde after `of=`, as in an assignment.
const HOME_MARK = '~';
const FIND_DELETE = '-delete';
// The options of find before its start paths, and the words that start its
// expression after them.
const FIND_LEAD_OPTIONS: readonly string[] = ['-H', '-L', '-P', '-E', '-X', '-d', '-s', '-x'];
const FIND_EXPRESSION = /^[-(!]/u;
const FIND = 'find';
const FIND_EXEC_OPTIONS: readonly string[] = ['-exec', '-ok'];
const FIND_EXECDIR_OPTIONS: readonly string[] = ['-execdir', '-okdir'];
const FIND_EXEC_ENDS: readonly string[] = [';', '+'];

// The paths a command removes, replaces, appends to or creates: the operands
// of rm, rmdir, unlink and truncate, the sources and target of mv, the target
// of cp, install and ln -f, the files of tee and sed -i, the of= of dd, the
// start paths of a find with -delete, and the operands of touch and mkdir.
// Redirections are read apart.
export function findPathWrites(command: Command): readonly PathWrite[] {
  const { name, args } = command;

  if (REMOVERS.includes(name)) {
    return readOperands(args, []).map(replace);
  }

  switch (name) {
    case 'mv':
      return [...findTargets(args, COPY_VALUED_OPTIONS, false), ...findSources(args).map(replace)];
    case 'cp':
      return findTargets(args, COPY_VALUED_OPTIONS, true);
    case 'ln':
      return args.some(({ text }) => LINK_FORCE.test(text))
        ? findTargets(args, COPY_VALUED_OPTIONS, false)
        : NONE;
    case 'install':
      return args.some(({ text }) => INSTALL_DIRECTORY_OPTIONS.includes(text))
        ? NONE
        : findTargets(args, INSTALL_VALUED_OPTIONS, false);
    case 'truncate':
      return readOperands(args, TRUNCATE_VALUED_OPTIONS).map(overwrite);
    case 'touch':
      return readOperands(args, TOUCH_VALUED_OPTIONS).map(create);
    case 'mkdir':
      return readOperands(args, MKDIR_VALUED_OPTIONS).map(create);
    case 'tee':
      return readOperands(args, []).map(args.some(({ text }) => TEE_APPEND.test(text))
        ? append
        : overwrite);
    case 'sed':
      return findSedFiles(args).map(replace);
    case 'dd':
      return args.filter(({ text }) => text.startsWith(DD_OUTPUT))
        .map((word) => overwrite(readDdOutput(word)));
    case 'find':
      return findDeletedStarts(args).map((word) => ({ kind: 'search', word }));
    default:
      return NONE;
  }
}

// The target of a copy, move or link: the directory of -t, or the last operand
// with the others as sources; one operand alone lands in the current
// directory.
function findTargets(
  args: readonly Word[],
  valued: readonly string[],
  isThroughLinks: boolean,
): readonly PathWrite[] {
  const operands = readOperands(args, valued);
  const directory = readOptionValue(args, TARGET_DIRECTORY_OPTIONS);
  const target = operands.at(-1);

  if (directory !== undefined) {
    return [{ kind: 'target', word: directory, sources: operands, isThroughLinks }];
  }

  if (target === undefined) {
    return NONE;
  }

  return operands.length === 1
    ? [{ kind: 'target', word: CURRENT_DIRECTORY, sources: operands, isThroughLinks }]
    : [{ kind: 'target', word: target, sources: operands.slice(0, -1), isThroughLinks }];
}

function findSources(args: readonly Word[]): readonly Word[] {
  const operands = readOperands(args, COPY_VALUED_OPTIONS);

  return readOptionValue(args, TARGET_DIRECTORY_OPTIONS) === undefined
    ? operands.slice(0, -1)
    : operands;
}

// The files sed -i edits: its operands, after the script when no -e or -f
// gives it, and after the empty suffix BSD sed reads after `-i` or `-I`.
function findSedFiles(args: readonly Word[]): readonly Word[] {
  if (!args.some(({ text }) => SED_IN_PLACE.test(text))) {
    return [];
  }

  const kept = args.filter((word, index) => !isBsdSuffix(word, args[index - 1]));
  const operands = readOperands(kept, SED_VALUED_OPTIONS);
  const hasScriptOption = kept.some(({ text }) => SED_SCRIPT_OPTIONS.includes(text));

  return hasScriptOption ? operands : operands.slice(1);
}

function isBsdSuffix(word: Word, before: Word | undefined): boolean {
  return word.text === '' && before !== undefined && SED_SHORT_IN_PLACE.includes(before.text);
}

// The start paths of a find, `.` when it names none. An option word right
// after the options the guard knows could be an option it does not know
// (`-D tree`, `-O3`, `-files0-from x`) as well as the start of the
// expression, so it comes back as the one start path, not literal, which
// refuses a write over the found files with the retry for a word the guard
// cannot tell.
export function readFindStarts(args: readonly Word[]): readonly Word[] {
  const lead = args.findIndex(({ text }) => !FIND_LEAD_OPTIONS.includes(text));
  const rest = args.slice(lead < 0 ? args.length : lead);
  const expression = rest.findIndex(({ text }) => FIND_EXPRESSION.test(text));
  const starts = rest.slice(0, expression < 0 ? rest.length : expression);

  const [first] = rest;

  if (first !== undefined && isOption(first.text)) {
    return [{ text: first.text, isLiteral: false }];
  }

  return starts.length === 0 ? [CURRENT_DIRECTORY] : starts;
}

// The commands of a find's -exec, -execdir, -ok and -okdir, each up to its
// `;` or `+`; none for any other command.
export function readFindExecs(command: Command): readonly FindExec[] {
  if (command.name !== FIND) {
    return [];
  }

  const execs: FindExec[] = [];
  const { args } = command;
  let index = 0;

  while (index < args.length) {
    const text = args[index]?.text ?? '';
    const isInFileDirectory = FIND_EXECDIR_OPTIONS.includes(text);
    const end = args.findIndex((word, at) => at > index && FIND_EXEC_ENDS.includes(word.text));
    const stop = end < 0 ? args.length : end;

    if (isInFileDirectory || FIND_EXEC_OPTIONS.includes(text)) {
      execs.push({ words: args.slice(index + 1, stop), isInFileDirectory });
      index = stop;
    }

    index += 1;
  }

  return execs;
}

function findDeletedStarts(args: readonly Word[]): readonly Word[] {
  return args.some(({ text }) => text === FIND_DELETE) ? readFindStarts(args) : [];
}

// The path of a dd of=, not literal when a tilde starts it.
function readDdOutput({ text, isLiteral }: Word): Word {
  const path = text.slice(DD_OUTPUT.length);

  return { text: path, isLiteral: isLiteral && !path.startsWith(HOME_MARK) };
}

function replace(word: Word): PathWrite {
  return { kind: 'replace', word };
}

function overwrite(word: Word): PathWrite {
  return { kind: 'overwrite', word };
}

function append(word: Word): PathWrite {
  return { kind: 'append', word };
}

function create(word: Word): PathWrite {
  return { kind: 'create', word };
}
