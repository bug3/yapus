import { existsSync, lstatSync, readFileSync, realpathSync, type Stats } from 'node:fs';
import { dirname, join } from 'node:path';
import { hashText } from '../../../shared/files/hash-text.ts';
import { validPath } from '../../session/valid-path.ts';
import { isPrivatePath } from '../review/is-private-path.ts';
import type { Change } from '../review/read-change.ts';

const EXECUTABLE = 0o100;
const NO_ENTRY: readonly string[] = ['ENOENT', 'ENOTDIR'];

export interface Snapshot extends Change {
  readonly files: readonly { readonly path: string; readonly text?: string }[];
}

function entry(path: string): Stats | undefined {
  try {
    return lstatSync(path);
  } catch (error) {
    if (error instanceof Error && 'code' in error && NO_ENTRY.includes(String(error.code))) {
      return undefined;
    }

    throw error;
  }
}

// A source may be created only inside real project directories. The nearest
// existing entry, the destination's own dangling symlink among them, must be a
// directory whose real path is itself, which judges every existing ancestor.
function creatable(full: string): boolean {
  let path = full;
  let info = entry(path);

  while (info === undefined) {
    path = dirname(path);
    info = entry(path);
  }

  return path !== full && info.isDirectory() && realpathSync(path) === path;
}

export function sources(cwd: string, paths: unknown, canCreate = false): Snapshot {
  if (!Array.isArray(paths) || paths.length === 0 || paths.length > 64
    || !paths.every((path: unknown) => typeof path === 'string' && validPath(path))) {
    throw new Error('Name up to 64 relative file paths inside the workspace');
  }

  let remaining = 128 * 1024;
  const files = paths.map((path: string) => {
    const full = join(cwd, path);

    if (isPrivatePath(path)) {
      throw new Error(`Do not send private state or credential files to a worker: ${ path }`);
    }

    if (canCreate && !existsSync(full)) {
      if (!creatable(full)) {
        throw new Error('Send regular project files only');
      }

      return { path, missing: true };
    }

    const info = lstatSync(full);

    if (realpathSync(full) !== full || !info.isFile()) {
      throw new Error('Send regular project files only');
    }

    remaining -= info.size;

    if (remaining < 0) {
      throw new Error('Source limit exceeded. Supply a smaller, complete scope');
    }

    const text = readFileSync(full, 'utf8');

    if (text.includes('\0')) {
      throw new Error('Cannot review a binary source');
    }

    return canCreate && (info.mode & EXECUTABLE) !== 0
      ? { path, text, executable: true } : { path, text };
  });

  return { paths: files.map((file) => file.path), text: JSON.stringify(files), files,
    tree: sourceTree(files) };
}

// The digest a job keeps of the files its worker read.
export function sourceTree(files: readonly object[]): string {
  return hashText(JSON.stringify(files));
}
