import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { workSlot, type WorkSlot } from '../../../shared/history/work-slot.ts';
import { isRecord } from '../../../shared/is-record.ts';
import { readRecord } from '../../../shared/files/read-record.ts';
import { writeRecord } from '../../../shared/files/write-record.ts';
import { withLock } from '../../../shared/files/with-lock.ts';
import type { Selection } from '../roles/select-worker.ts';
import type { Folder, Landing } from '../worker/job-folder.ts';

// A job's folder, recorded at its start, with what its landing read once it ended.
type Recorded = Folder & Partial<Landing>;

interface Request {
  readonly selection?: Selection;
  readonly slot?: WorkSlot;
  readonly paths?: readonly string[];
  readonly slice?: string;
  readonly planDigest?: string;
  readonly author?: string;
  readonly base?: string;
  readonly call: string;
  readonly role: string;
  readonly limit: number;
  readonly capacity: number;
  readonly tree: string;
  readonly generation: number;
}

interface Change {
  readonly state: 'running' | 'completed' | 'failed' | 'cancelled' | 'unknown';
  readonly generation: number;
  readonly text?: string;
  readonly verdict?: string;
  readonly thread?: string;
  readonly shortened?: boolean;
  // Omitted preserves the recorded folder. Explicit undefined removes it from the JSON.
  readonly folder?: Recorded | undefined;
}

export interface Job extends Request {
  readonly id: string;
  readonly state: 'reserved' | Change['state'];
  readonly pid: number;
  readonly started: number;
  readonly updated: number;
  readonly text?: string;
  readonly verdict?: string;
  readonly thread?: string;
  readonly shortened?: boolean;
  readonly folder?: Recorded;
  readonly fallbackReason?: string;
}

interface Ledger {
  readonly format: 1;
  readonly jobs: readonly Job[];
  readonly denied: number;
  readonly repeats: number;
}

type Admission =
  | { kind: 'reserved' | 'duplicate'; id: string }
  | { kind: 'over-limit' | 'busy'; id: '' };

export function ledger(directory: string): string {
  return join(directory, 'jobs.json');
}

export function snapshot(directory: string): Ledger {
  const file = ledger(directory);

  if (!existsSync(file)) {
    return { format: 1, jobs: [], denied: 0, repeats: 0 };
  }

  const saved = readRecord(file);

  if (saved.format !== 1 || !Array.isArray(saved.jobs) || !saved.jobs.every(isJob)
    || typeof saved.denied !== 'number' || typeof saved.repeats !== 'number') {
    throw new Error('Invalid Orchestra ledger. Reconcile before launching');
  }

  return { format: 1, jobs: saved.jobs, denied: saved.denied, repeats: saved.repeats };
}

function isJob(job: unknown): job is Job {
  return isRecord(job) && typeof job.id === 'string' && typeof job.call === 'string'
    && typeof job.role === 'string' && typeof job.tree === 'string'
    && typeof job.state === 'string' && typeof job.generation === 'number'
    && ['reserved', 'running', 'completed', 'failed', 'cancelled', 'unknown'].includes(job.state)
    && typeof job.pid === 'number' && typeof job.started === 'number'
    && typeof job.updated === 'number' && typeof job.capacity === 'number'
    && typeof job.limit === 'number'
    && (job.fallbackReason === undefined || typeof job.fallbackReason === 'string')
    && (job.folder === undefined || (isRecord(job.folder) && typeof job.folder.root === 'string'
      && typeof job.folder.git === 'string' && typeof job.folder.branch === 'string'));
}

export function isPending(job: Job): boolean {
  return job.state === 'reserved' || job.state === 'running' || job.state === 'unknown';
}

// Signal 0 sends nothing. A process of another user answers EPERM and is alive.
export function isOrphaned(job: Job): boolean {
  try {
    process.kill(job.pid, 0);

    return false;
  } catch (error) {
    return error instanceof Error && 'code' in error && error.code === 'ESRCH';
  }
}

export function reserve(directory: string, request: Request): Admission {
  return withLock(directory, () => {
    const saved = snapshot(directory);
    const { jobs } = saved;
    const old = jobs.find((job) => job.call === request.call);

    if (old !== undefined) {
      writeRecord(ledger(directory), { ...saved, repeats: saved.repeats + 1 });

      return { kind: 'duplicate', id: old.id };
    }

    const isFull = jobs.length >= request.limit;
    const isWriter = request.role === 'builder' || request.role === 'finisher';
    const hasOverlap = isWriter && jobs.some((job) => isPending(job)
      && job.paths?.some((path) => request.paths?.includes(path) === true) === true);

    if (isFull || hasOverlap || jobs.filter(isPending).length >= request.capacity) {
      writeRecord(ledger(directory), { ...saved, denied: saved.denied + 1 });

      return { kind: isFull ? 'over-limit' : 'busy', id: '' };
    }

    if (request.slot !== undefined && !workSlot(request.slot, 'take', process.pid)) {
      writeRecord(ledger(directory), { ...saved, denied: saved.denied + 1 });

      return { kind: 'over-limit', id: '' };
    }

    const id = randomUUID();
    const job: Job = {
      ...request, id, pid: process.pid, state: 'reserved',
      started: Date.now(), updated: Date.now(),
    };

    writeRecord(ledger(directory), { ...saved, jobs: [...jobs, job] });

    return { kind: 'reserved', id };
  });
}

// Record the folder or why the job fell back before starting the turn, so the record
// survives the loss of the controller.
export function recordFolder(
  directory: string, id: string, change: { readonly generation: number }
    & ({ readonly folder: Folder } | { readonly fallbackReason: string }),
): boolean {
  return withLock(directory, () => {
    const saved = snapshot(directory);
    const old = saved.jobs.find((job) => job.id === id);

    if (old?.generation !== change.generation || old.state !== 'reserved') {
      return false;
    }

    const updated = { ...old, ...change, updated: Date.now() };
    const jobs = saved.jobs.map((job) => job.id === id ? updated : job);

    writeRecord(ledger(directory), { ...saved, jobs });

    return true;
  });
}

export function settle(directory: string, id: string, change: Change): boolean {
  return withLock(directory, () => {
    const saved = snapshot(directory);
    const old = saved.jobs.find((job) => job.id === id);

    if (old?.generation !== change.generation || !isPending(old)
      || old.state === 'unknown' || (change.state === 'running' && old.state !== 'reserved')) {
      return false;
    }

    if (old.slot !== undefined && change.state !== 'running' && change.state !== 'unknown'
      && !workSlot(old.slot, 'finish', old.pid)) {
      return false;
    }

    const updated = { ...old, ...change, updated: Date.now() };
    const jobs = saved.jobs.map((job) => job.id === id ? updated : job);

    writeRecord(ledger(directory), { ...saved, jobs });

    return true;
  });
}
