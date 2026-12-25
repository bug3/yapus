import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  getDirtyLines, getNewPaths, getOwnCommits, type OwnCommit, type SessionTree,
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
  '(?:^|/)__snapshots__/', '^\\.yapus/',
].join('|'), 'u');
// What one hook reads of files. A file past either bound is no text someone
// wrote in one change, and is not read.
const MAX_FILE_BYTES = 1024 * 1024;
const MAX_READ_BYTES = 4 * MAX_FILE_BYTES;
const HASH_LENGTH = 8;
const MISSING = 'ENOENT';

// The lines of a file as hashes, or undefined for one that was not read.
type Reader = (path: string) => readonly string[] | undefined;

// What the session's lines are counted from: the tree as it stands.
export function getCountStart(tree: SessionTree, seconds: number): CountStart {
  const read = makeReader(tree.root);
  const files = [...getDirtyLines(tree).map(([path]) => path), ...getNewPaths(tree)]
    .filter(isCounted)
    .map((path) => ({ path, lines: read(path) }));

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
// then, as it stands now or in the session's last commit of it.
export function countSessionLines(tree: SessionTree, start: CountStart): number {
  const commits = getOwnCommits(tree, start.seconds);
  const dirtyLines = getDirtyLines(tree);
  const newPaths = getNewPaths(tree);
  const dirty = new Set([...dirtyLines.map(([path]) => path), ...newPaths]);
  const read = makeReader(tree.root);
  const isKnown = (path: string) => Object.hasOwn(start.files, path)
    || start.unread.includes(path);
  const known = Object.entries(start.files)
    .reduce((sum, [path, before]) =>
      sum + countChange(before, (dirty.has(path)
        ? read(path) : readCommitted(tree, commits, path)) ?? before), 0);
  const added = newPaths.filter((path) => isCounted(path) && !isKnown(path))
    .reduce((sum, path) => sum + (read(path)?.length ?? 0), 0);

  return known + added + [...dirtyLines, ...commits.flatMap(({ lines }) => lines)]
    .filter(([path]) => isCounted(path) && !isKnown(path))
    .reduce((sum, [, lines]) => sum + lines, 0);
}

// The lines of a file in the last commit of the session that changed it, or
// undefined when none did: a file that a stash or a checkout took away was not
// changed.
function readCommitted(
  tree: SessionTree,
  commits: readonly OwnCommit[],
  path: string,
): readonly string[] | undefined {
  const last = commits.findLast(({ lines }) => lines.some(([name]) => name === path));

  if (last === undefined) {
    return undefined;
  }

  // The listing is empty for a file the commit deleted.
  const isHeld = tree.read(['ls-tree', '--name-only', '-z', last.id, '--', path]) !== '';

  return isHeld ? hashLines(tree.read(['cat-file', 'blob', `${ last.id }:${ path }`])) : [];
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

function hashLines(text: string): string[] {
  return text === '' ? [] : text.replace(/\n$/u, '').split('\n').map((line) =>
    createHash('sha256').update(line).digest('base64').slice(0, HASH_LENGTH));
}
