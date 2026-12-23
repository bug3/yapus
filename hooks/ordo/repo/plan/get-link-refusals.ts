import { lstatSync } from 'node:fs';
import { join } from 'node:path';

// One line for each symbolic link a write would go through: a written path
// itself or a folder above it. The file behind a link can lie outside the
// repository, where its changes show in no status and git gives nothing back.
// The files a setup removes lie at the root, and a removed link goes alone.
export function getLinkRefusals(root: string, written: readonly string[]): string[] {
  return [...new Set(written.flatMap(getSteps))]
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
