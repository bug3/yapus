import {
  chmodSync, lstatSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync,
} from 'node:fs';
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { hashText } from '../../../shared/files/hash-text.ts';
import { readRecord } from '../../../shared/files/read-record.ts';
import { withLock } from '../../../shared/files/with-lock.ts';
import { validPath } from '../../orchestra/plans/waves.ts';
import { loadState } from '../run/load-state.ts';
import { saveState } from '../run/save-state.ts';
import { location, type Target } from '../undo/location.ts';
import { point } from '../undo/point.ts';

interface Change {
  readonly path: string;
  readonly before: string;
  readonly content: string;
}

// One regular file, already tracked at handover. No child receives this
// function as a tool. An edit based on stale bytes cannot replace a human edit.
export function writeTarget(target: Target, change: Change): void {
  const where = location(target);

  withLock(where.directory, () => {
    const state = loadState(where);
    const path = join(where.root, change.path);
    const marker = readRecord(join(where.common, 'yapus-codex-afk'));

    if (marker.id !== state.id || state.controller !== process.pid || state.id !== target.id
      || !['ready', 'checking'].includes(state.phase) || Date.now() >= state.deadline
      || !validPath(change.path) || !state.allowed.includes(change.path)
      || state.processes.length > 0 || realpathSync(dirname(path)) !== dirname(path)
      || !lstatSync(path).isFile() || hashText(readFileSync(path, 'utf8')) !== change.before) {
      throw new Error('Blocked a stale or unauthorized AFK write');
    }

    const prior = point(where, state.point);

    if (!prior.modes.some((entry) => entry.path === change.path)) {
      throw new Error('File missing from the handover');
    }

    const temporary = `${ path }.${ randomUUID() }`;

    try {
      writeFileSync(temporary, change.content, { flag: 'wx', mode: 0o600 });
      chmodSync(temporary, lstatSync(path).mode & 0o777);
      renameSync(temporary, path);
    } finally {
      rmSync(temporary, { force: true });
    }

    saveState(where.directory, {
      ...state, phase: 'ready', revision: state.revision + 1, results: [],
      notes: [...state.notes, `Changed ${ change.path } in the original worktree.`],
    });
  });
}
