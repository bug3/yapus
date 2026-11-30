import {
  copyFileSync,
  lstatSync,
  mkdirSync,
  readlinkSync,
  realpathSync,
  rmSync,
  type Stats,
  symlinkSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { appendRunRow } from '../record/append-run-row.ts';
import type { Backup, Skipped } from './get-backups-to-restore.ts';

const PARENT_MOVED = 'a parent directory is a link or lies elsewhere than the backup recorded';
const NO_ENTRY: readonly string[] = ['ENOENT', 'ENOTDIR'];
const NOT_A_FILE = 'it is neither a file nor a link';

export interface Undo {
  readonly runDirectory: string;
  // The directory under backups/ the undo copies present contents into.
  readonly undoDirectory: string;
  // The ISO time of the undo's backup rows.
  readonly time: string;
}

export interface Restored {
  readonly restored: readonly string[];
  readonly skipped: readonly Skipped[];
}

// Puts each backup's copy back in place of its original, a link as a link,
// or removes the original when the backup has no copy, and returns the
// originals; a file getOriginalRefusal refuses at that moment is skipped
// with its reason, and the others go on. The original, a file or a link, is
// removed first, so no write follows a link.
export function restoreBackups(backups: readonly Backup[]): Restored {
  const checked = backups.map((backup) => ({
    backup,
    reason: getOriginalRefusal(backup.original),
  }));

  for (const { backup: { original, copy }, reason } of checked) {
    if (reason === undefined) {
      rmSync(original, { force: true });
    }

    if (reason === undefined && copy !== undefined) {
      mkdirSync(dirname(original), { recursive: true });
      copyEntry(copy, original, lstatSync(copy));
    }
  }

  return {
    restored: checked.flatMap(({ backup, reason }) =>
      reason === undefined ? [backup.original] : []),
    skipped: checked.flatMap(({ backup, reason }) =>
      reason === undefined ? [] : [{ original: backup.original, reason }]),
  };
}

// Why a copy may not be written in place of the original, or the original
// removed: the nearest entry above it that exists, a link left dangling or a
// file included, is not a directory whose real path is the one the backup
// recorded, since a parent was replaced by a link, a file or a move, so the
// write would land elsewhere or fail; or the original exists and is neither
// a file nor a link. Undefined when it may.
export function getOriginalRefusal(original: string): string | undefined {
  let directory = dirname(original);
  let entry = findEntry(directory);

  while (entry === undefined && dirname(directory) !== directory) {
    directory = dirname(directory);
    entry = findEntry(directory);
  }

  if (entry?.isDirectory() !== true || findRealPath(directory) !== directory) {
    return PARENT_MOVED;
  }

  const present = findEntry(original);

  return present === undefined || present.isFile() || present.isSymbolicLink()
    ? undefined
    : NOT_A_FILE;
}

// Copies the present content of every original that exists, a file or a
// link, into the undo directory under its absolute path, with a backup row
// in the run's record, so a later undo can put it back, and returns the
// originals that do not exist, which a later undo removes again. Runs before
// the undo changes any file, on backups getOriginalRefusal let through.
export function saveOriginals(backups: readonly Backup[], undo: Undo): readonly string[] {
  return backups.flatMap(({ original }) => {
    const present = findEntry(original);

    if (present === undefined) {
      return [original];
    }

    const copy = join(undo.undoDirectory, original);

    mkdirSync(dirname(copy), { recursive: true });
    copyEntry(original, copy, present);
    appendRunRow(undo.runDirectory, {
      kind: 'backup',
      original,
      copy,
      bytes: present.size,
    }, undo.time);

    return [];
  });
}

// Copies a file's content, or makes a link with a link's target.
function copyEntry(from: string, to: string, stats: Stats): void {
  if (stats.isSymbolicLink()) {
    symlinkSync(readlinkSync(from), to);
  } else {
    copyFileSync(from, to);
  }
}

function findRealPath(path: string): string | undefined {
  try {
    return realpathSync(path);
  } catch {
    return undefined;
  }
}

// The entry at path, a link not followed; undefined when nothing is there,
// a file standing where a directory of the path should be included.
function findEntry(path: string): Stats | undefined {
  try {
    return lstatSync(path);
  } catch (error) {
    if (error instanceof Error && 'code' in error && NO_ENTRY.includes(String(error.code))) {
      return undefined;
    }

    throw error;
  }
}
