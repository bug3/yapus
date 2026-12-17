import { join } from 'node:path';
import { readRecord } from '../../../shared/files/read-record.ts';
import { isRecord } from '../../../shared/is-record.ts';
import { isSafeId } from '../../../shared/is-safe-id.ts';
import type { Location } from '../undo/location.ts';
import type { State } from './save-state.ts';

const PHASES = [
  'ready', 'checking', 'waiting', 'held', 'cancelled', 'expired', 'failed', 'lost', 'finished',
] as const;

function isState(raw: unknown): raw is State {
  return isRecord(raw) && raw.format === 1 && isSafeId(raw.id) && isSafeId(raw.point)
    && typeof raw.stamp === 'string' && typeof raw.baseline === 'string'
    && typeof raw.controller === 'number' && typeof raw.start === 'number'
    && typeof raw.deadline === 'number' && typeof raw.revision === 'number'
    && PHASES.some((phase) => phase === raw.phase)
    && Array.isArray(raw.allowed) && raw.allowed.every((path) => typeof path === 'string')
    && Array.isArray(raw.notes) && Array.isArray(raw.processes)
    && raw.processes.every((pid: unknown) => typeof pid === 'number' && pid > 0
      && Number.isSafeInteger(pid)) && Array.isArray(raw.results) && isRecord(raw.handover)
    && Array.isArray(raw.handover.checks) && Array.isArray(raw.handover.backups)
    && Array.isArray(raw.handover.fences) && typeof raw.handover.review === 'boolean';
}

export function loadState(where: Location): State {
  const saved = readRecord(join(where.directory, 'run.json'));

  if (!isState(saved) || saved.repository !== where.repository || saved.root !== where.root) {
    throw new Error('Wrong worktree or unusable AFK state. Check the last report');
  }

  return saved;
}

export function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);

    return true;
  } catch (error) {
    return !(error instanceof Error && 'code' in error && error.code === 'ESRCH');
  }
}
