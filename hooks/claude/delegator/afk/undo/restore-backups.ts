import { copyFileSync, lstatSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { appendRunRow } from '../record/append-run-row.ts';
import type { Backup } from './get-backups-to-restore.ts';

export interface Undo {
  readonly runDirectory: string;
  // The directory under backups/ the undo copies present contents into.
  readonly undoDirectory: string;
  // The ISO time of the undo's backup rows.
  readonly time: string;
}

// Puts each backup's copy back over its original, or removes the original
// when the backup has no copy, and returns the originals.
export function restoreBackups(backups: readonly Backup[]): readonly string[] {
  for (const { original, copy } of backups) {
    if (copy === undefined) {
      rmSync(original, { force: true });
    } else {
      mkdirSync(dirname(original), { recursive: true });
      copyFileSync(copy, original);
    }
  }

  return backups.map(({ original }) => original);
}

// Copies the present content of every original that exists as a file into
// the undo directory under its absolute path, with a backup row in the run's
// record, so a later undo can put it back, and returns the originals that do
// not exist, which a later undo removes again. Runs before the undo changes
// any file.
export function saveOriginals(backups: readonly Backup[], undo: Undo): readonly string[] {
  return backups.flatMap(({ original }) => {
    const present = lstatSync(original, { throwIfNoEntry: false });

    if (present === undefined) {
      return [original];
    }

    const copy = join(undo.undoDirectory, original);

    mkdirSync(dirname(copy), { recursive: true });
    copyFileSync(original, copy);
    appendRunRow(undo.runDirectory, {
      kind: 'backup',
      original,
      copy,
      bytes: present.size,
    }, undo.time);

    return [];
  });
}
