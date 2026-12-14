import { realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path';
import type { Word } from '../../../../shared/gates/gh/shell/split-commands.ts';

// The platforms whose usual file systems ignore case, where `~/.SSH` is
// `~/.ssh`.
const CASE_FREE_PLATFORMS: readonly NodeJS.Platform[] = ['darwin', 'win32'];
const HOME_MARK = '~';
const HOME_PREFIX = '~/';
const PARENT = '..';
const CURRENT = '.';
// A variable that names the home directory at the start of a word, in or
// out of double quotes: `$HOME` or `${HOME}`, then `/` or the end. No other
// variable is read.
const HOME_VARIABLE = /^(?:\$HOME|\$\{HOME\})(?=\/|$)/u;
// What the shell expands that is no glob: a variable or a command
// substitution.
const UNREAD = /[$`]/u;

// What the shell would expand in the text of a word: a variable, a command
// substitution, a glob, a brace list or range (`{a,b}`, `{1..3}`).
export const EXPANSION = /[$`*?[]|\{[^}]*(?:,|\.\.)[^}]*\}/u;

// The absolute path a word names, from `cwd` (undefined when a cd hid it),
// with its directory's symbolic links resolved so a path compares with the
// project root and a `..` read after the links before it; `~` and `~/...`
// lead to `home`. Undefined when the word does not tell the path: a
// variable, a command substitution, a glob, a brace expansion, `~user`, an
// empty word, or a relative path with no known cwd.
export function resolvePathWord(
  word: Word,
  cwd: string | undefined,
  home: string,
): string | undefined {
  const text = readLiteralText(readHomeVariable(word), home);

  if (text === undefined || text === '' || EXPANSION.test(text)) {
    return undefined;
  }

  if (isAbsolute(text)) {
    return toRealPath(resolveThroughLinks(sep, text));
  }

  return cwd === undefined ? undefined : toRealPath(resolveThroughLinks(cwd, text));
}

// The absolute path a text names from `start`, read as the file system reads
// it: a `..` leads to the parent of the path before it with its links
// resolved, so `link/..` is the parent of the link's target, not `start`.
function resolveThroughLinks(start: string, text: string): string {
  let path = resolve(start);

  for (const name of text.split(sep)) {
    if (name === PARENT) {
      path = dirname(toFullRealPath(path));
    } else if (name !== '' && name !== CURRENT) {
      path = join(path, name);
    }
  }

  return path;
}

// The path that the text of a word before its first expansion names, for a
// word that cannot be resolved whole (`~/.ssh/id_*`, `~/.aws/$f`); undefined
// when no text stands before the expansion or the word holds none.
export function resolvePathPrefix(
  word: Word,
  cwd: string | undefined,
  home: string,
): string | undefined {
  const read = readHomeVariable(word);
  const at = read.text.search(EXPANSION);
  const prefix = at < 0 ? '' : read.text.slice(0, at);
  // A leading tilde keeps its meaning: one the split left unquoted leads home,
  // and one in a literal word, which was quoted, stays text. A word that holds
  // a `$` or a backtick is not literal, so a quoted tilde in it is read as
  // home, an over-skip written as a limit.
  const isTilde = prefix === HOME_MARK || prefix.startsWith(HOME_PREFIX);

  return prefix === ''
    ? undefined
    : resolvePathWord({ text: prefix, isLiteral: read.isLiteral || !isTilde }, cwd, home);
}

// The absolute glob pattern a word names, for a word whose only expansions
// are globs (`~/.s*/id_rsa`, `$HOME/.[an]*/credentials`); undefined for a
// word that holds a variable other than a leading HOME or a command
// substitution, one with no glob, `~user`, or a relative word with no known
// cwd.
export function resolvePathPattern(
  word: Word,
  cwd: string | undefined,
  home: string,
): string | undefined {
  const { text, isLiteral } = readHomeVariable(word);
  const isTilde = !isLiteral && (text === HOME_MARK || text.startsWith(HOME_PREFIX));

  if (UNREAD.test(text) || !EXPANSION.test(text)) {
    return undefined;
  }

  if (isTilde) {
    return resolvePatternThroughLinks(home, text.slice(HOME_MARK.length));
  }

  if (!isLiteral) {
    return undefined;
  }

  if (isAbsolute(text)) {
    return resolvePatternThroughLinks(sep, text);
  }

  return cwd === undefined ? undefined : resolvePatternThroughLinks(cwd, text);
}

// The absolute glob pattern a text names from `start`: the names before the
// one that holds the first expansion read as resolveThroughLinks reads them,
// as the shell opens them to expand the glob, and the rest joined, a `..` in
// it cancelling the name before it. What a `..` after a glob opens depends on
// what the glob matched, so `l*/../.ssh/id_rsa` through a link `l` is read
// as `.ssh/id_rsa` beside `l`, a limit: only a word that hides its path
// climbs out of a glob.
function resolvePatternThroughLinks(start: string, text: string): string {
  const cut = text.lastIndexOf(sep, text.search(EXPANSION)) + 1;

  return join(resolveThroughLinks(start, text.slice(0, cut)), text.slice(cut));
}

// The path with every symbolic link resolved, a link at the end included,
// for a write that goes through a link to the file it points at; a path that
// does not exist resolves as toRealPath resolves it.
export function toFullRealPath(path: string): string {
  try {
    return realpathSync.native(path);
  } catch {
    return toRealPath(path);
  }
}

// The path with the symbolic links of its directory resolved, in the case
// the file system holds it; the last name is kept, since rm and mv act on a
// link itself. Of a directory that does not exist, its nearest existing
// directory is resolved and the names below it kept, as a write that creates
// them lands under that directory's real path.
export function toRealPath(path: string): string {
  const directory = dirname(path);

  if (directory !== path) {
    return join(toFullRealPath(directory), basename(path));
  }

  try {
    return realpathSync.native(path);
  } catch {
    return path;
  }
}

// A path as the guard compares it: in lower case on a platform whose file
// systems ignore case, so a name written in another case is the same file.
export function foldCase(path: string, platform: NodeJS.Platform = process.platform): string {
  return CASE_FREE_PLATFORMS.includes(platform) ? path.toLowerCase() : path;
}

// A word the split left not literal whose text starts with `$HOME` or
// `${HOME}`, read as one that starts with a tilde; any other word as it is.
function readHomeVariable(word: Word): Word {
  return !word.isLiteral && HOME_VARIABLE.test(word.text)
    ? { text: word.text.replace(HOME_VARIABLE, HOME_MARK), isLiteral: false }
    : word;
}

function readLiteralText(word: Word, home: string): string | undefined {
  if (word.isLiteral) {
    return word.text;
  }

  // A word is not literal when a tilde starts it; the rest must hold no
  // other expansion. Its `..` stays for resolveThroughLinks to read.
  if (word.text === HOME_MARK) {
    return home;
  }

  return word.text.startsWith(HOME_PREFIX) && !EXPANSION.test(word.text)
    ? `${ home }${ sep }${ word.text.slice(HOME_PREFIX.length) }`
    : undefined;
}
