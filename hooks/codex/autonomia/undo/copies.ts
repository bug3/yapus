import { createHash, randomUUID } from 'node:crypto';
import {
  chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { isRecord } from '../../../shared/is-record.ts';
import { validPath } from '../../orchestra/plans/waves.ts';
import type { Location } from './location.ts';

const MAX_BYTES = 100 * 1024 * 1024;

export interface Copy {
  readonly path: string;
  readonly digest: string;
  readonly mode: number;
}

export function copies(where: Location, folder: string, paths: readonly string[]): Copy[] {
  let remaining = MAX_BYTES;
  const directory = join(folder, 'copies');

  mkdirSync(directory, { recursive: true, mode: 0o700 });

  return [...new Set(paths)].map((path) => {
    const target = validTarget(where.root, path);
    const stat = lstatSync(target, { throwIfNoEntry: false });

    if (stat === undefined) {
      return { path, digest: 'absent', mode: 0 };
    }

    remaining -= stat.size;

    if (!stat.isFile() || remaining < 0) {
      throw new Error('AFK copies support regular files up to 100 MB in total');
    }

    const bytes = readFileSync(target);
    const digest = checksum(bytes);
    const destination = join(directory, digest);

    if (!existsSync(destination)) {
      writeFileSync(destination, bytes, { mode: 0o600, flag: 'wx' });
    }

    return { path, digest, mode: stat.mode & 0o777 };
  });
}

function validTarget(root: string, path: string): string {
  const full = join(root, path);

  if (!validPath(path) || path.startsWith('.yapus/')
    || realpathSync(dirname(full)) !== dirname(full)
    || lstatSync(full, { throwIfNoEntry: false })?.isSymbolicLink() === true) {
    throw new Error('A backup must be a regular file in the worktree');
  }

  return full;
}

export function verifyCopies(raw: unknown, folder: string, root: string): Copy[] {
  if (!Array.isArray(raw)) {
    throw new Error('Missing backup inventory');
  }

  return raw.map((entry: unknown) => {
    if (!isRecord(entry) || typeof entry.path !== 'string' || typeof entry.digest !== 'string'
      || typeof entry.mode !== 'number' || !Number.isSafeInteger(entry.mode)
      || entry.mode < 0 || entry.mode > 0o777) {
      throw new Error('Invalid backup inventory');
    }

    const { path, digest, mode } = entry;
    const target = validTarget(root, path);
    const existing = lstatSync(target, { throwIfNoEntry: false });

    if (existing !== undefined && !existing.isFile()) {
      throw new Error('Backup target is no longer a regular file');
    }

    if (digest !== 'absent') {
      const file = join(folder, 'copies', digest);

      if (!/^[0-9a-f]{64}$/.test(digest) || realpathSync(file) !== file
        || checksum(readFileSync(file)) !== digest) {
        throw new Error('Missing or changed AFK backup');
      }
    }

    return { path, digest, mode };
  });
}

export function putCopies(root: string, folder: string, saved: readonly Copy[]): void {
  for (const { path, digest, mode } of saved) {
    const target = validTarget(root, path);

    if (digest === 'absent') {
      rmSync(target, { force: true });
    } else {
      const bytes = readFileSync(join(folder, 'copies', digest));

      if (checksum(bytes) !== digest) {
        throw new Error('Backup changed during restore');
      }

      const temporary = `${ target }.${ randomUUID() }`;

      writeFileSync(temporary, bytes, { mode, flag: 'wx' });
      chmodSync(temporary, mode);
      renameSync(temporary, target);
    }
  }
}

function checksum(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}
