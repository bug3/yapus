import { lstatSync } from 'node:fs';
import { join } from 'node:path';
import { findMemoryDirectory } from './find-memory-directory.ts';
import { RULES } from './get-memory-directory.ts';

// The code of a path that does not exist.
const MISSING = 'ENOENT';

// The project's rules directory, or undefined where the project holds none:
// no memory directory, nothing named rules in it, or a file or a link in its
// place, since the memory's reader follows no link. Throws when the memory
// directory cannot be searched.
export function findRulesDirectory(projectRoot: string): string | undefined {
  const memoryDirectory = findMemoryDirectory(projectRoot);

  if (memoryDirectory === undefined) {
    return undefined;
  }

  const rulesDirectory = join(memoryDirectory, RULES);

  return isOwnDirectory(rulesDirectory) ? rulesDirectory : undefined;
}

// Whether the path is a directory itself, not a link to one; false where
// nothing is there.
export function isOwnDirectory(path: string): boolean {
  try {
    return lstatSync(path).isDirectory();
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === MISSING) {
      return false;
    }

    throw error;
  }
}
