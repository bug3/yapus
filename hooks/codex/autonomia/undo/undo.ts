import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { checkProject } from '../guard/check-project.ts';
import { isAlive, loadState } from '../run/load-state.ts';
import { field, readRecord } from '../../../shared/files/read-record.ts';
import { withLock } from '../../../shared/files/with-lock.ts';
import { writeRecord } from '../../../shared/files/write-record.ts';
import { withIndexLock } from './index-file.ts';
import { location, type Target } from './location.ts';
import { capturePoint, point, restorePoint } from './point.ts';

export function saveHandover(target: Target, extra: readonly string[]): string {
  const where = location(target);
  const marker = join(where.directory, 'restore.json');

  return withLock(where.directory, () => {
    if (existsSync(marker)) {
      throw new Error('Run already has a restore point. Use its status');
    }

    const original = capturePoint(where, extra);

    writeRecord(marker, {
      format: 1, root: where.root, repository: where.repository, target: original.id,
    });

    return join(where.directory, original.id);
  });
}

// Capture what the person has now, even when another undo was interrupted.
// The target stays protected until every restore step is complete.
export function undo(target: Target): string {
  const where = location(target);
  const marker = join(where.directory, 'restore.json');

  if (!existsSync(marker)) {
    throw new Error('No verified restore point for this project and run');
  }

  const directory = join(where.common, 'yapus-restore');

  return withLock(directory, () => withIndexLock(where, (install) => {
    checkProject(where, target, true);

    if (existsSync(join(where.directory, 'run.json'))) {
      const run = loadState(where);

      if (run.processes.some(isAlive) || ['ready', 'checking', 'waiting'].includes(run.phase)) {
        throw new Error('Stop all writers and other restores first');
      }
    }

    const state = readRecord(marker);

    if (state.format !== 1 || state.repository !== where.repository || state.root !== where.root) {
      throw new Error('Wrong repository or worktree. Return to the original checkout');
    }

    const saved = point(where, field(state, 'target'));
    const paths = saved.files.map((file) => file.path);
    const current = capturePoint(where, paths);
    const interrupted = state.pending === undefined ? undefined : point(where,
      field(state, 'pending'));

    if (interrupted !== undefined) {
      writeRecord(join(where.directory, `recovery-${ current.id }.json`), {
        protected: current.id, interrupted: interrupted.id, target: saved.id,
      });
    }

    const next = interrupted?.id ?? current.id;

    writeRecord(marker, { ...state, pending: next });
    restorePoint(where, saved, install);
    writeRecord(marker, {
      format: 1, root: where.root, repository: where.repository, target: next,
      restored: saved.id,
    });

    return saved.id;
  }));
}
