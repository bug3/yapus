import { lstatSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Layout, Segment } from '../../repository/store-layout/get-layout-violations.ts';
import type { BasePaths } from './judge-tree.ts';

const GIT_DIRECTORY = '.git';

// The absolute paths, sorted, of every file, directory and link below the
// existing directories of the declared roots on the given bases, each root
// listed from the literal start of its segments; nothing under a `.git`
// directory is listed and no link is followed.
export function listTree(layout: Layout, roots: BasePaths): string[] {
  const starts = layout.roots.flatMap((root) => {
    const base = 'base' in root ? roots[root.base] : undefined;

    return base === undefined ? [] : [join(base, ...getLiteralStart(root.segments))];
  });
  const entries = new Set(starts.filter(isDirectory).flatMap(listBelow));

  return [...entries].sort();
}

// The leading segments that hold literals alone, as names.
function getLiteralStart(segments: readonly Segment[]): string[] {
  const end = segments.findIndex((segment) => segment.some((piece) => piece.kind !== 'literal'));

  return segments.slice(0, end === -1 ? segments.length : end).map((segment) =>
    segment.map((piece) => piece.kind === 'literal' ? piece.text : '').join(''));
}

function isDirectory(path: string): boolean {
  return lstatSync(path, { throwIfNoEntry: false })?.isDirectory() === true;
}

function listBelow(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.name !== GIT_DIRECTORY)
    .flatMap((entry) => {
      const path = join(directory, entry.name);

      return entry.isDirectory() ? [path, ...listBelow(path)] : [path];
    });
}
