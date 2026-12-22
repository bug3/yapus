import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { runGit } from '../../../../../shared/git/run-git.ts';
import { getFileType } from './get-file-type.ts';

export interface Place {
  // An absolute path.
  readonly root: string;
  // From the root.
  readonly path: string;
}

const GLOB = /[^/]*\*.*$/u;
const SEPARATOR = '\0';
// Without the monitor that the repository's own configuration can name, since Git
// would run it as a command.
const LISTED = [
  '-c', 'core.fsmonitor=false',
  'ls-files', '-z', '--cached', '--others', '--exclude-standard', '--',
];

// The files in the folder that the path or its glob names, but for those git
// ignores, since the name of a folder does not tell which files are changed
// there. A folder that is not there yet stands for the nearest one above it. None
// for a path that ends in a file type, for the root and for a folder git cannot
// read.
export function listFiles({ root, path }: Place): string[] {
  const folder = getFileType(path) === undefined ? findFolder(root, path.replace(GLOB, '')) : '';

  if (folder === '') {
    return [];
  }

  try {
    return runGit([...LISTED, folder], root, process.env).stdout
      .split(SEPARATOR).filter((file) => file !== '');
  } catch {
    return [];
  }
}

function findFolder(root: string, folder: string): string {
  const above = dirname(folder);

  if (folder === '' || existsSync(join(root, folder))) {
    return folder;
  }

  return above === '.' ? '' : findFolder(root, above);
}
