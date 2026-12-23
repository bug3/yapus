import { lstatSync } from 'node:fs';
import { join } from 'node:path';

// One line for each written path that is a symbolic link, in the order given:
// a write would go through it to a file whose changes the status of the
// repository does not show and git cannot give back.
export function getLinkRefusals(root: string, written: readonly string[]): string[] {
  return written
    .filter((path) =>
      lstatSync(join(root, path), { throwIfNoEntry: false })?.isSymbolicLink() === true)
    .map((path) => `${ path } is a symbolic link; put a file in its place first, since the write `
      + 'would go to the file it names');
}
