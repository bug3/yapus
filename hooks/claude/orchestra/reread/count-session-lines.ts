import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  getDirtyPaths, getHead, getNewPaths, getOwnCommits, MAX_FILE_BYTES, readTexts, type SessionTree,
} from './get-session-tree.ts';

// The lines of each file that differed from its commit when the count began,
// each line as a short hash, so that no text of the project is stored.
export type KnownFiles = Readonly<Record<string, readonly string[]>>;

export interface CountStart {
  readonly seconds: number;
  // The commit the tree stood on.
  readonly revision: string;
  readonly files: KnownFiles;
  // Those that were not read, of which nothing later can be counted.
  readonly unread: readonly string[];
}

// A path no hand writes line by line: a lockfile, a snapshot, the records
// yapus keeps in the project; and one that git writes in quotes.
const LEFT_OUT = new RegExp([
  '\\.lock$', '\\.lockfile$', '\\.lock\\.json$', '\\.snap$',
  '(?:^|/)(?:package-lock|npm-shrinkwrap)\\.json$', '(?:^|/)pnpm-lock\\.yaml$', '(?:^|/)go\\.sum$',
  '(?:^|/)__snapshots__/', '(?:^|/)\\.yapus/', '["\\\\\\p{Cc}]',
].join('|'), 'u');
// What one hook reads of files in the tree.
const MAX_READ_BYTES = 4 * MAX_FILE_BYTES;
// More changed files than this are no change of a session but a folder git
// should ignore, and looking at each would hold up every stop.
const MAX_PATHS = 10_000;
const HASH_LENGTH = 8;
const MISSING: readonly unknown[] = ['ENOENT', 'ENOTDIR'];

// The lines of a file as hashes: none for one that does not stand there, and
// undefined for one that was not read.
type Lines = readonly string[] | undefined;
type Reader = (path: string) => Lines;

// What the session's lines are counted from: the tree as it stands.
export function getCountStart(tree: SessionTree, seconds: number): CountStart {
  const read = makeReader(tree.root);
  const files = getOpenPaths(tree).map((path) => ({ path, lines: read(path) }));

  return {
    seconds,
    revision: getHead(tree),
    files: Object.fromEntries(files.flatMap(({ path, lines }) =>
      lines === undefined ? [] : [[path, lines]])),
    unread: files.flatMap(({ path, lines }) => lines === undefined ? [path] : []),
  };
}

// The lines the session changed since the start, added and deleted ones
// together, in each of its commits and in what differs from HEAD now.
export function countSessionLines(tree: SessionTree, start: CountStart): number {
  const unread = new Set(start.unread);
  const isRead = (path: string) => isCounted(path) && !unread.has(path);
  const open = getOpenPaths(tree).filter(isRead);
  const steps = getOwnCommits(tree, start.seconds)
    .map(({ id, base, paths }) => ({ id, base, paths: paths.filter(isRead) }))
    .map(({ id, base, paths }) => ({
      paths, before: readAt(tree, base, paths), after: readAt(tree, id, paths),
    }));

  steps.push({ paths: open, before: readAt(tree, 'HEAD', open), after: makeReader(tree.root) });
  const committed = readAt(tree, start.revision, Array.from(
    new Set(steps.flatMap(({ paths }) => paths)),
  ).filter((path) => !Object.hasOwn(start.files, path)));

  return steps.flatMap(({ paths, before, after }) => paths.map((path) => countChange({
    start: Object.hasOwn(start.files, path) ? start.files[path] : committed(path),
    before: before(path),
    after: after(path),
  }))).reduce((sum, lines) => sum + lines, 0);
}

// The files that differ from HEAD and count, new ones too.
function getOpenPaths(tree: SessionTree): string[] {
  const paths = new Set([...getDirtyPaths(tree), ...getNewPaths(tree)]);

  if (paths.size > MAX_PATHS) {
    throw new Error(`over ${ String(MAX_PATHS) } files differ from HEAD`);
  }

  return Array.from(paths).filter(isCounted);
}

function readAt(tree: SessionTree, commit: string, paths: readonly string[]): Reader {
  const texts = readTexts(tree, commit, paths);

  return (path) => {
    const text = texts.get(path);

    return text === undefined && texts.has(path) ? undefined : hashLines(text ?? '');
  };
}

function isCounted(path: string): boolean {
  return !LEFT_OUT.test(path);
}

// A file at the start of the count, and before and after one step of the
// session: a commit, or what differs from HEAD.
interface FileStep {
  readonly start: Lines;
  readonly before: Lines;
  readonly after: Lines;
}

// The lines the step added beyond what the file held at the start or before
// the step, and those it deleted that both held. So neither what a merge put
// in between nor what a reset took back and the session commits again counts,
// however the commits are cut.
function countChange({ start, before, after }: FileStep): number {
  if (start === undefined || before === undefined || after === undefined) {
    return 0;
  }

  const [atStart, atBefore, atAfter] = [countEach(start), countEach(before), countEach(after)];

  return Array.from(new Set([...before, ...after])).reduce((sum, line) => {
    const [first = 0, second = 0, now = 0] = [atStart, atBefore, atAfter]
      .map((counts) => counts.get(line));

    return sum + Math.max(0, now - Math.max(first, second), Math.min(first, second) - now);
  }, 0);
}

function countEach(lines: readonly string[]): Map<string, number> {
  const counts = new Map<string, number>();

  for (const line of lines) {
    counts.set(line, (counts.get(line) ?? 0) + 1);
  }

  return counts;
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
      return error instanceof Error && 'code' in error && MISSING.includes(error.code)
        ? [] : undefined;
    }
  };
}

// Git may store other line ends than the tree holds, so they are left out.
function hashLines(text: string): string[] {
  return text === '' ? [] : text.replace(/\r?\n$/u, '').split(/\r?\n/u).map((line) =>
    createHash('sha256').update(line).digest('base64').slice(0, HASH_LENGTH));
}
