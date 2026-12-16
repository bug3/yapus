import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { validPath } from '../../session/valid-path.ts';
import type { Change } from '../review/read-change.ts';

export interface Snapshot extends Change {
  readonly files: readonly { readonly path: string; readonly text?: string }[];
}

export function sources(cwd: string, paths: unknown, canCreate = false): Snapshot {
  if (!Array.isArray(paths) || paths.length === 0 || paths.length > 64
    || !paths.every((path: unknown) => typeof path === 'string' && validPath(path))) {
    throw new Error('Name up to 64 relative file paths inside the workspace');
  }

  let remaining = 128 * 1024;
  const files = paths.map((path: string) => {
    const full = join(cwd, path);

    if (/(^|\/)(\.env(?:\.|$)|\.yapus\/(?:sessions|memory|afk)\/)|\.(?:pem|key)$/i.test(path)) {
      throw new Error('Do not send private state or credential files to a worker');
    }

    if (canCreate && !existsSync(full)) {
      return { path, missing: true };
    }

    if (realpathSync(full) !== full || !lstatSync(full).isFile()) {
      throw new Error('Send regular project files only');
    }

    remaining -= lstatSync(full).size;

    if (remaining < 0) {
      throw new Error('Source limit exceeded. Supply a smaller, complete scope');
    }

    const text = readFileSync(full, 'utf8');

    if (text.includes('\0')) {
      throw new Error('Cannot review a binary source');
    }

    return { path, text };
  });
  const text = JSON.stringify(files);

  return { paths: files.map((file) => file.path), text, files,
    tree: createHash('sha256').update(text).digest('hex') };
}
