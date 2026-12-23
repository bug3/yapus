import { lstatSync } from 'node:fs';
import { join } from 'node:path';

export interface TouchedPaths {
  readonly written: readonly string[];
  readonly removed: readonly string[];
}

// One line for each symbolic link a write or a removal would go through: a
// written path itself or a folder above it, and a folder above a removed path,
// since a removed link goes alone. The file behind a link can lie outside the
// repository, where its changes show in no status and git gives nothing back.
export function getLinkRefusals(root: string, { written, removed }: TouchedPaths): string[] {
  const passed = [...written.flatMap(getSteps), ...removed.flatMap((path) =>
    getSteps(path).slice(0, -1))];

  return [...new Set(passed)]
    .filter((path) => isLink(join(root, path)))
    .map((path) => `${ path } is a symbolic link; put what it names in its place first, since `
      + 'the change would go through it');
}

// The path and every folder above it, the topmost first.
function getSteps(path: string): string[] {
  const names = path.split('/');

  return [...names.keys()].map((index) => names.slice(0, index + 1).join('/'));
}

// A path below a file, which no link leads through, is none.
function isLink(path: string): boolean {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
}
