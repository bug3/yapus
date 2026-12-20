import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { workDirectory, workRecord } from '../../../shared/history/work-record.ts';
import { workSlot, type WorkSlot } from '../../../shared/history/work-slot.ts';
import { isRecord } from '../../../shared/is-record.ts';
import { readRecord } from '../../../shared/files/read-record.ts';
import { writeRecord } from '../../../shared/files/write-record.ts';
import { withLock } from '../../../shared/files/with-lock.ts';
import { pastDeadline } from '../../session/job-evidence.ts';
import { isRole, roles } from '../roles/roles.ts';
import type { Selection } from '../roles/select-worker.ts';
import type { Folder, Landing } from '../worker/job-folder.ts';

export const CAPACITY = 4;

export const NATIVE_ROLE = 'mcp-operator';

// A job's folder, recorded at its start, with what its landing read once it ended.
type Recorded = Folder & Partial<Landing>;

interface Request {
  readonly selection?: Selection;
  readonly slot?: WorkSlot;
  readonly paths?: readonly string[];
  readonly slice?: string;
  readonly planDigest?: string;
  readonly plan?: string;
  readonly author?: string;
  readonly base?: string;
  readonly call: string;
  readonly role: string;
  readonly route?: 'native';
  readonly limit: number;
  readonly capacity: number;
  readonly tree: string;
  readonly generation: number;
}

interface Replacement {
  readonly selection: Selection;
  readonly modelFallback: { readonly model: string; readonly reason: string };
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
  // Native children are identified by thread, never by the short-lived hook process.
  readonly pid?: number;
  readonly started: number;
  readonly deadline?: number;
  readonly updated: number;
  readonly text?: string;
  readonly verdict?: string;
  readonly thread?: string;
  readonly shortened?: boolean;
  readonly folder?: Recorded | undefined;
  readonly fallbackReason?: string;
  readonly modelFallback?: Replacement['modelFallback'];
}

interface Ledger {
  readonly format: 1;
  readonly jobs: readonly Job[];
  readonly denied: number;
  readonly repeats: number;
}

// Memento counts jobs on disk as launches. Keep failed starts available
// for result and duplicate calls without charging the next handoff.
interface Saved extends Ledger {
  readonly failedStarts?: readonly Job[];
  readonly refund?: Job;
}

type Admission =
  | { kind: 'reserved' | 'duplicate'; id: string }
  | { kind: 'over-limit' | 'busy'; id: '' };

export function ledger(directory: string): string {
  return join(directory, 'jobs.json');
}

export function snapshot(directory: string): Ledger {
  const current = readCurrent(directory);
  const { failedStarts, ...saved } = current.refund === undefined ? current
    : withLock(directory, () => recover(directory, readLocked(directory)));

  return failedStarts === undefined ? saved : {
    ...saved, jobs: [...saved.jobs, ...failedStarts].sort((a, b) => a.started - b.started),
  };
}

// A stop must be durable before settlement attempts any pending refund.
export function nativeJobs(directory: string): readonly Job[] {
  return readCurrent(directory).jobs.filter(isNativeRoute);
}

function isNativeRoute({ route, role }: {
  readonly route?: unknown; readonly role?: unknown;
}): boolean {
  // Older reservations and callers identify the operator by role.
  return route === 'native' || (route === undefined && role === NATIVE_ROLE);
}

// Recheck under the lock so a concurrent completion cannot be overwritten.
function readCurrent(directory: string): Saved {
  const saved = readLedger(directory);
  const now = Date.now();

  return saved.jobs.some((job) => pastDeadline(job, now))
    ? withLock(directory, () => readLocked(directory)) : saved;
}

function readLocked(directory: string): Saved {
  const saved = readLedger(directory);
  const now = Date.now();

  if (!saved.jobs.some((job) => pastDeadline(job, now))) {
    return saved;
  }

  const jobs = saved.jobs.map((job) => pastDeadline(job, now)
    ? { ...job, state: 'cancelled' as const, updated: now } : job);
  const updated = { ...saved, jobs };

  writeRecord(ledger(directory), updated);

  return updated;
}

function readLedger(directory: string): Saved {
  const file = ledger(directory);

  if (!existsSync(file)) {
    return { format: 1, jobs: [], denied: 0, repeats: 0 };
  }

  const saved = readRecord(file);
  const { failedStarts, refund } = saved;

  if (saved.format !== 1 || !Array.isArray(saved.jobs) || !saved.jobs.every(isJob)
    || (refund !== undefined && (!isJob(refund) || refund.state !== 'failed'
      || !saved.jobs.some((job) => job.id === refund.id && job.state === 'reserved')))
    || (failedStarts !== undefined && (!Array.isArray(failedStarts)
      || !failedStarts.every((job: unknown) => isJob(job) && job.state === 'failed')))
    || typeof saved.denied !== 'number' || typeof saved.repeats !== 'number') {
    throw new Error('Invalid Orchestra ledger. Reconcile before launching');
  }

  return {
    format: 1, jobs: saved.jobs, denied: saved.denied, repeats: saved.repeats,
    ...failedStarts === undefined ? {} : { failedStarts },
    ...refund === undefined ? {} : { refund },
  };
}

function isJob(job: unknown): job is Job {
  return isRecord(job) && typeof job.id === 'string' && typeof job.call === 'string'
    && typeof job.role === 'string' && typeof job.tree === 'string'
    && typeof job.state === 'string' && typeof job.generation === 'number'
    && ['reserved', 'running', 'completed', 'failed', 'cancelled', 'unknown'].includes(job.state)
    && (job.route === undefined || job.route === 'native')
    && (isNativeRoute(job) ? job.pid === undefined : typeof job.pid === 'number')
    && (job.deadline === undefined || (job.route === 'native' && typeof job.deadline === 'number'))
    && typeof job.started === 'number'
    && typeof job.updated === 'number' && typeof job.capacity === 'number'
    && typeof job.limit === 'number'
    && (job.modelFallback === undefined || (isRecord(job.modelFallback)
      && typeof job.modelFallback.model === 'string'
      && typeof job.modelFallback.reason === 'string'))
    && (job.fallbackReason === undefined || typeof job.fallbackReason === 'string')
    && (job.folder === undefined || (isRecord(job.folder) && typeof job.folder.root === 'string'
      && typeof job.folder.git === 'string' && typeof job.folder.branch === 'string'));
}

export function isPending(job: Job): boolean {
  return job.state === 'reserved' || job.state === 'running' || job.state === 'unknown';
}

// Signal 0 sends nothing. A process of another user answers EPERM and is alive.
export function isOrphaned(job: Job): boolean {
  if (job.pid === undefined) {
    return false;
  }

  try {
    process.kill(job.pid, 0);

    return false;
  } catch (error) {
    return error instanceof Error && 'code' in error && error.code === 'ESRCH';
  }
}

export function reserve(directory: string, request: Request): Admission {
  return withLock(directory, () => {
    const saved = recover(directory, readLocked(directory));
    const { jobs } = saved;
    const old = jobs.find((job) => job.call === request.call)
      ?? saved.failedStarts?.find((job) => job.call === request.call);

    if (old !== undefined) {
      writeRecord(ledger(directory), { ...saved, repeats: saved.repeats + 1 });

      return { kind: 'duplicate', id: old.id };
    }

    // The work record already excludes every charge. Express the allowance
    // as a session total before comparing it with the jobs in this ledger.
    const { slot } = request;
    const limit = slot === undefined ? request.limit : Math.min(request.limit,
      jobs.length + (workRecord(slot.store, slot.id).remaining ?? 0));
    const isFull = jobs.length >= limit;
    const isWriter = request.role === 'builder' || request.role === 'finisher';
    const hasOverlap = isWriter && jobs.some((job) => isPending(job)
      && job.paths?.some((path) => request.paths?.includes(path) === true) === true);

    if (isFull || hasOverlap || jobs.filter(isPending).length >= request.capacity) {
      writeRecord(ledger(directory), { ...saved, denied: saved.denied + 1 });

      return { kind: isFull ? 'over-limit' : 'busy', id: '' };
    }

    const pid = isNativeRoute(request) ? undefined : process.pid;

    if (slot !== undefined && !workSlot(slot, 'take', pid)) {
      writeRecord(ledger(directory), { ...saved, denied: saved.denied + 1 });

      return { kind: 'over-limit', id: '' };
    }

    const id = randomUUID();
    const started = Date.now();
    const job: Job = {
      ...request, limit, id, ...pid === undefined ? { route: 'native' } : { pid },
      state: 'reserved',
      started, updated: started,
      ...pid === undefined && isRole(request.role)
        ? { deadline: started + roles[request.role].timeout } : {},
    };

    writeRecord(ledger(directory), { ...saved, jobs: [...jobs, job] });

    return { kind: 'reserved', id };
  });
}

// Record the folder or a fallback before the turn, while the job is still reserved.
export function recordOpening(
  directory: string, id: string, change: { readonly generation: number }
    & (Replacement | { readonly folder: Folder } | { readonly fallbackReason: string }),
): boolean {
  return withLock(directory, () => {
    const saved = recover(directory, readLocked(directory));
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

export { recordOpening as recordFolder };

export function settle(directory: string, id: string, change: Change): boolean {
  return withLock(directory, () => {
    const current = readLocked(directory);
    const saved = recover(directory, current);

    if (current.refund?.id === id) {
      return change.state === 'failed' && change.generation === current.refund.generation;
    }

    const old = saved.jobs.find((job) => job.id === id);

    if (old?.generation !== change.generation || !isPending(old)
      || old.state === 'unknown' || (change.state === 'running' && old.state !== 'reserved')) {
      return false;
    }

    // A generic failure proves no failed native start. A child binding resolves a reservation,
    // and only endReservation ends one on a native hook's proof.
    if (isNativeRoute(old) && old.state === 'reserved'
      && (change.state !== 'running' || change.thread === undefined || change.thread.trim() === ''
        || saved.jobs.some((job) => job.thread === change.thread))) {
      return false;
    }

    const updated = { ...old, ...change, updated: Date.now() };

    if (old.slot !== undefined && old.state === 'reserved' && change.state === 'failed') {
      return refundStart(directory, saved, updated) !== undefined;
    }

    if (old.slot !== undefined && old.pid !== undefined
      && change.state !== 'running' && change.state !== 'unknown'
      && !workSlot(old.slot, 'finish', old.pid)) {
      return false;
    }

    const jobs = saved.jobs.map((job) => job.id === id ? updated : job);

    writeRecord(ledger(directory), { ...saved, jobs });

    return true;
  });
}

// End a native reservation whose spawn failed in the parent's rollout or whose child was
// interrupted before it bound. The job leaves the pending places and keeps its launch.
export function endReservation(directory: string, id: string, change: {
  readonly generation: number; readonly state: 'failed' | 'cancelled'; readonly text?: string;
}): boolean {
  return withLock(directory, () => {
    const saved = recover(directory, readLocked(directory));
    const old = saved.jobs.find((job) => job.id === id);

    if (old === undefined || !isNativeRoute(old) || old.generation !== change.generation
      || old.state !== 'reserved') {
      return false;
    }

    const updated = { ...old, ...change, updated: Date.now() };
    const jobs = saved.jobs.map((job) => job.id === id ? updated : job);

    writeRecord(ledger(directory), { ...saved, jobs });

    return true;
  });
}

// Finish the pending refund under the ledger lock before another job can replace its receipt.
function recover(directory: string, saved: Saved): Saved {
  if (saved.refund === undefined) {
    return saved;
  }

  const recovered = refundStart(directory, saved, saved.refund);

  if (recovered === undefined) {
    throw new Error('Cannot refund the failed start. Reconcile the task owner and allowance');
  }

  return recovered;
}

function refundStart(root: string, saved: Saved, failed: Job): Saved | undefined {
  const { id } = failed;
  const job = saved.jobs.find((entry) => entry.id === id);

  if (job?.slot === undefined) {
    return undefined;
  }

  const { pid, slot } = job;
  const directory = workDirectory(slot.store);
  const retired = {
    format: saved.format, denied: saved.denied, repeats: saved.repeats,
    jobs: saved.jobs.filter((entry) => entry.id !== id),
    failedStarts: [...saved.failedStarts ?? [], failed],
  };

  return withLock(directory, () => {
    const work = workRecord(slot.store, slot.id);

    // A retry after the credit must not take another reservation with the same pid.
    if ('lastRefund' in work && work.lastRefund === id) {
      writeRecord(ledger(root), retired);

      return retired;
    }

    const owner = work.sessions.at(-1);
    const index = pid === undefined ? -1 : work.processes.indexOf(pid);

    if ((pid !== undefined && index < 0) || work.released || work.generation !== slot.generation
      || owner?.session !== slot.session || owner.client !== slot.client
      || work.remaining === undefined) {
      return undefined;
    }

    const processes = [...work.processes];

    if (index >= 0) {
      processes.splice(index, 1);
    }

    if (saved.refund === undefined) {
      writeRecord(ledger(root), { ...saved, refund: failed });
    }

    writeRecord(join(directory, `${ slot.id }.json`), {
      ...work, processes, remaining: work.remaining + 1, lastRefund: id,
    });
    writeRecord(ledger(root), retired);

    return retired;
  });
}
