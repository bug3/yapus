import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  getDirtyLines, getNewPaths, getOwnCommits, type SessionTree,
} from './get-session-tree.ts';

// The lines of each file that differed from its commit when the count began,
// each line as a short hash, so that no text of the project is stored.
export type KnownFiles = Readonly<Record<string, readonly string[]>>;

export interface CountStart {
  readonly seconds: number;
  readonly files: KnownFiles;
  // Those that were not read, of which nothing later can be counted.
  readonly unread: readonly string[];
}

// A path no hand writes line by line: a lockfile, a snapshot, the records
// yapus keeps in the project.
const LEFT_OUT = new RegExp([
  '\\.lock$', '\\.lockfile$', '\\.lock\\.json$', '\\.snap$',
  '(?:^|/)(?:package-lock|npm-shrinkwrap)\\.json$', '(?:^|/)pnpm-lock\\.yaml$', '(?:^|/)go\\.sum$',
  '(?:^|/)__snapshots__/', '(?:^|/)\\.yapus/',
].join('|'), 'u');
// What one hook reads of files. A file past either bound is no text someone
// wrote in one change, and is not read.
const MAX_FILE_BYTES = 1024 * 1024;
const MAX_READ_BYTES = 4 * MAX_FILE_BYTES;
// More changed files than this are no change of a session but a folder git
// should ignore, and looking at each would hold up every stop.
const MAX_PATHS = 10_000;
const HASH_LENGTH = 8;
const MISSING = 'ENOENT';
const NEW_FILE = 'new';

// The lines of a file as hashes, or undefined for one that was not read.
type Reader = (path: string) => readonly string[] | undefined;

// What the session's lines are counted from: the tree as it stands.
export function getCountStart(tree: SessionTree, seconds: number): CountStart {
  const read = makeReader(tree.root);
  const files = Array.from(getDirtyFiles(tree).keys(), (path) => ({ path, lines: read(path) }));

  return {
    seconds,
    files: Object.fromEntries(files.flatMap(({ path, lines }) =>
      lines === undefined ? [] : [[path, lines]])),
    unread: files.flatMap(({ path, lines }) => lines === undefined ? [path] : []),
  };
}

// The lines the session changed since the start, added and deleted ones
// together: what each of its commits changed, and what differs from HEAD now.
// A file that differed at the start already is compared with what it held
// then, in the first commit of the session that holds it or else as it stands
// now; what came after that commit counts as in any other file.
export function countSessionLines(tree: SessionTree, start: CountStart): number {
  const read = makeReader(tree.root);
  const unread = new Set(start.unread);
  const dirty = getDirtyFiles(tree);
  const commits = getOwnCommits(tree, start.seconds)
    .map(({ id, lines }) => ({ id, lines: new Map(lines) }));
  const paths = new Set([...dirty.keys(), ...commits.flatMap(({ lines }) => [...lines.keys()])]);

  return Array.from(paths)
    .filter((path) => isCounted(path) && !unread.has(path) && !isLarge(tree, path))
    .reduce((sum, path) => {
      const before = Object.hasOwn(start.files, path) ? start.files[path] : undefined;
      const own = commits.filter(({ lines }) => lines.has(path));
      const [first] = own;

      if (before !== undefined && first === undefined) {
        return sum + countChange(before, read(path) ?? before);
      }

      const isKnown = before !== undefined && first !== undefined;
      const known = isKnown ? countChange(before, readCommitted(tree, first.id, path)) : 0;
      const committed = own.slice(isKnown ? 1 : 0)
        .reduce((lines, commit) => lines + (commit.lines.get(path) ?? 0), 0);
      const now = dirty.get(path) ?? 0;

      return sum + known + committed + (now === NEW_FILE ? read(path)?.length ?? 0 : now);
    }, 0);
}

// The files that differ from HEAD and count, each with its changed lines, or
// NEW_FILE for one git does not know.
function getDirtyFiles(tree: SessionTree): Map<string, number | typeof NEW_FILE> {
  const files = new Map<string, number | typeof NEW_FILE>(getDirtyLines(tree));

  for (const path of getNewPaths(tree)) {
    files.set(path, NEW_FILE);
  }

  if (files.size > MAX_PATHS) {
    throw new Error(`over ${ String(MAX_PATHS) } files differ from HEAD`);
  }

  return new Map(Array.from(files).filter(([path]) => isCounted(path)));
}

// The lines of a file in a commit, none for one the commit deleted.
function readCommitted(tree: SessionTree, commit: string, path: string): readonly string[] {
  const isHeld = tree.read(['ls-tree', '--name-only', '-z', commit, '--', path]) !== '';

  return isHeld ? hashLines(tree.read(['cat-file', 'blob', `${ commit }:${ path }`])) : [];
}

// Whether the file stands in the tree past the bound of one file.
function isLarge(tree: SessionTree, path: string): boolean {
  return (lstatSync(join(tree.root, path), { throwIfNoEntry: false })?.size ?? 0) > MAX_FILE_BYTES;
}

function isCounted(path: string): boolean {
  return !LEFT_OUT.test(path);
}

// The lines that stand in one of the two and not in the other, as often as
// they do.
function countChange(before: readonly string[], after: readonly string[]): number {
  const left = new Map<string, number>();

  for (const line of before) {
    left.set(line, (left.get(line) ?? 0) + 1);
  }

  const kept = after.filter((line) => {
    const count = left.get(line) ?? 0;

    left.set(line, count - 1);

    return count > 0;
  }).length;

  return before.length + after.length - 2 * kept;
}

// Reads files below root within the bounds. A file that is gone has no lines;
// one that is binary, no regular file or not to be read is not read.
function makeReader(root: string): Reader {
  let left = MAX_READ_BYTES;

  return (path) => {
    try {
      const entry = lstatSync(join(root, path));

      if (!entry.isFile() || entry.size > Math.min(MAX_FILE_BYTES, left)) {
        return undefined;
      }

      const bytes = readFileSync(join(root, path));

      left -= bytes.length;

      return bytes.includes(0) ? undefined : hashLines(bytes.toString('utf8'));
    } catch (error) {
      return error instanceof Error && 'code' in error && error.code === MISSING ? [] : undefined;
    }
  };
}

// Git may store other line ends than the tree holds, so they are left out.
function hashLines(text: string): string[] {
  return text === '' ? [] : text.replace(/\r?\n$/u, '').split(/\r?\n/u).map((line) =>
    createHash('sha256').update(line).digest('base64').slice(0, HASH_LENGTH));
}
