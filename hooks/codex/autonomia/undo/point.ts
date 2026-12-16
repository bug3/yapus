import { createHash, randomUUID } from 'node:crypto';
import {
  chmodSync, existsSync, lstatSync, readFileSync, realpathSync, renameSync, writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import {
  getPointRefusal, readRestorePoint,
} from '../../../shared/afk/restore/read-restore-point.ts';
import {
  recordRestorePoint, removeRestorePoint, type RestorePoint,
} from '../../../shared/afk/restore/record-restore-point.ts';
import { restoreRepository } from '../../../shared/afk/restore/restore-repository.ts';
import { writeRestorePoint } from '../../../shared/afk/restore/write-restore-point.ts';
import { hashText } from '../../../shared/files/hash-text.ts';
import { readRecord } from '../../../shared/files/read-record.ts';
import { writeRecord } from '../../../shared/files/write-record.ts';
import { isRecord } from '../../../shared/is-record.ts';
import { isSafeId } from '../../../shared/is-safe-id.ts';
import { validPath } from '../../orchestra/plans/waves.ts';
import { copies, type Copy, putCopies, verifyCopies } from './copies.ts';
import type { Location } from './location.ts';

interface Mode {
  readonly path: string;
  readonly mode: number;
}

export interface Point {
  readonly id: string;
  readonly point: RestorePoint;
  readonly modes: readonly Mode[];
  readonly files: readonly Copy[];
  readonly index: Buffer | undefined;
}

function kept(id: string): string {
  return `refs/yapus/afk/codex/${ id }`;
}

function isMode(entry: unknown): entry is Mode {
  return isRecord(entry) && typeof entry.path === 'string' && validPath(entry.path)
    && typeof entry.mode === 'number' && Number.isInteger(entry.mode)
    && entry.mode >= 0 && entry.mode <= 0o777;
}

export function point(where: Location, id: string): Point {
  if (!isSafeId(id)) {
    throw new Error('Unknown restore point id');
  }

  const folder = join(where.directory, id);
  const manifest = readRecord(join(folder, 'manifest.json'));
  const refs = join(folder, 'refs.json');
  const stored = readRestorePoint(refs);

  if (realpathSync(folder) !== folder || manifest.format !== 1 || manifest.root !== where.root
    || manifest.repository !== where.repository
    || manifest.refs !== hashText(readFileSync(refs, 'utf8'))
    || !Array.isArray(manifest.modes) || !manifest.modes.every(isMode)) {
    throw new Error('Wrong repository, worktree or damaged AFK checkpoint');
  }

  const refusal = getPointRefusal(where.git, stored, kept(id));

  if (refusal !== undefined) {
    throw new Error(`Unverified restore point. ${ refusal }`);
  }

  const files = verifyCopies(manifest.files, folder, where.root);
  const index = manifest.index === 'absent' ? undefined : readFileSync(join(folder, 'index'));

  if (index !== undefined && createHash('sha256').update(index).digest('hex') !== manifest.index) {
    throw new Error('The saved Git index changed');
  }

  return { id, point: stored, modes: manifest.modes, files, index };
}

export function capturePoint(where: Location, extra: readonly string[]): Point {
  const id = randomUUID();
  const folder = join(where.directory, id);
  const files = copies(where, folder, extra);
  const index = existsSync(where.index) ? readFileSync(where.index) : undefined;
  const paths = where.git.read(['ls-files', '-z', '--cached', '--others', '--exclude-standard'])
    .stdout.split('\0').filter(Boolean);
  const modes = paths.flatMap((path) => {
    const stat = lstatSync(join(where.root, path), { throwIfNoEntry: false });

    return stat?.isFile() === true ? [{ path, mode: stat.mode & 0o777 }] : [];
  });

  if (index !== undefined) {
    writeFileSync(join(folder, 'index'), index, { flag: 'wx', mode: 0o600 });
  }

  const snapshot = recordRestorePoint(where.root, kept(id));

  try {
    const refs = writeRestorePoint(folder, snapshot);

    writeRecord(join(folder, 'manifest.json'), {
      format: 1, repository: where.repository, root: where.root, files, modes,
      refs: hashText(readFileSync(refs, 'utf8')),
      index: index === undefined ? 'absent' : createHash('sha256').update(index).digest('hex'),
    });

    return point(where, id);
  } catch (error) {
    removeRestorePoint(where.root, kept(id));

    throw error;
  }
}

export function restorePoint(where: Location, saved: Point): void {
  const folder = join(where.directory, saved.id);

  restoreRepository(where.git, saved.point);

  for (const entry of saved.modes) {
    const path = join(where.root, entry.path);

    if (realpathSync(path) !== path || !lstatSync(path).isFile()) {
      throw new Error('File type changed. Check the interrupted restore');
    }

    chmodSync(path, entry.mode);
  }

  if (saved.index !== undefined) {
    const temp = `${ where.index }.${ randomUUID() }`;

    writeFileSync(temp, saved.index, { mode: 0o600, flag: 'wx' });
    renameSync(temp, where.index);
  }

  putCopies(where.root, folder, saved.files);
}
