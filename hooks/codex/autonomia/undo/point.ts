import { randomUUID } from 'node:crypto';
import { chmodSync, lstatSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import {
  getPointRefusal, readRestorePoint,
} from '../../../shared/afk/restore/read-restore-point.ts';
import {
  recordRestorePoint, removeRestorePoint, type RestorePoint,
} from '../../../shared/afk/restore/record-restore-point.ts';
import { restoreFilesAndRefs } from '../../../shared/afk/restore/restore-repository.ts';
import { writeRestorePoint } from '../../../shared/afk/restore/write-restore-point.ts';
import { hashText } from '../../../shared/files/hash-text.ts';
import { readRecord } from '../../../shared/files/read-record.ts';
import { writeRecord } from '../../../shared/files/write-record.ts';
import { isRecord } from '../../../shared/is-record.ts';
import { isSafeId } from '../../../shared/is-safe-id.ts';
import { validPath } from '../../session/valid-path.ts';
import { copies, type Copy, putCopies, verifyCopies } from './copies.ts';
import { type Index, indexDigest, indexFile, type InstallIndex, saveIndex } from './index-file.ts';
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
  readonly index: Index;
}

function kept(id: string): string {
  return `refs/yapus/afk/codex/${ id }`;
}

function isMode(entry: unknown): entry is Mode {
  return isRecord(entry) && typeof entry.path === 'string' && validPath(entry.path)
    && typeof entry.mode === 'number' && Number.isInteger(entry.mode)
    && entry.mode >= 0 && entry.mode <= 0o777;
}

function checkModes(where: Location, tree: string, modes: readonly Mode[]): void {
  const entries = where.git.run(['--no-replace-objects', 'ls-tree', '-r', '-z', tree, '--']);
  const hasLinksAsFiles = where.git.run([
    'config', '--type=bool', '--default=true', '--get', 'core.symlinks',
  ]) === 'false';
  const regular = new Set(entries.split('\0')
    .filter((entry) => /^100(?:644|755) blob /.test(entry)
      || (hasLinksAsFiles && entry.startsWith('120000 blob ')))
    .map((entry) => entry.slice(entry.indexOf('\t') + 1)));

  if (!modes.every(({ path }) => regular.delete(path))) {
    throw new Error('Duplicate or unknown file mode in restore point');
  }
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

  // A tree can retain a blob ID after the blob is lost. Walk just the two
  // saved trees before restoreRepository moves a branch or replaces a file.
  const objects = where.git.run([
    '--no-replace-objects', 'rev-list', '--verify-objects', '--no-object-names', '--missing=print',
    `${ stored.index }^{tree}`, `${ stored.workingTree }^{tree}`, '--',
  ]);

  if (/^\?/m.test(objects)) {
    throw new Error('Missing objects in the saved Git trees. Check the restore point');
  }

  checkModes(where, stored.workingTree, manifest.modes);
  const files = verifyCopies(manifest.files, folder, where.root);
  const index = indexFile(where, { folder, manifest, commit: stored.index });

  return { id, point: stored, modes: manifest.modes, files, index };
}

export function capturePoint(where: Location, extra: readonly string[]): Point {
  const id = randomUUID();
  const folder = join(where.directory, id);
  const files = copies(where, folder, extra);
  const index = saveIndex(where, folder);
  const paths = where.git.read(['ls-files', '-z', '--cached', '--others', '--exclude-standard'])
    .stdout.split('\0').filter(Boolean);
  const modes = paths.flatMap((path) => {
    const stat = lstatSync(join(where.root, path), { throwIfNoEntry: false });

    return stat?.isFile() === true ? [{ path, mode: stat.mode & 0o777 }] : [];
  });

  const snapshot = recordRestorePoint(where.root, kept(id), indexDigest(index, { files, modes }));

  try {
    const refs = writeRestorePoint(folder, snapshot);

    writeRecord(join(folder, 'manifest.json'), {
      format: 1, repository: where.repository, root: where.root, files, modes,
      refs: hashText(readFileSync(refs, 'utf8')),
      ...index,
    });

    return point(where, id);
  } catch (error) {
    removeRestorePoint(where.root, kept(id));

    throw error;
  }
}

export function restorePoint(where: Location, saved: Point, install: InstallIndex): void {
  const folder = join(where.directory, saved.id);

  restoreFilesAndRefs(where.git, saved.point);

  for (const entry of saved.modes) {
    const path = join(where.root, entry.path);

    if (realpathSync(path) !== path || !lstatSync(path).isFile()) {
      throw new Error('File type changed. Check the interrupted restore');
    }

    chmodSync(path, entry.mode);
  }

  install(saved.index);
  putCopies(where.root, folder, saved.files);
}
