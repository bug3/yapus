import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import { workDirectory, workRecord } from '../../../shared/history/work-record.ts';
import { workSlot, type WorkSlot } from '../../../shared/history/work-slot.ts';
import { isRecord } from '../../../shared/is-record.ts';
import { readRecord } from '../../../shared/files/read-record.ts';
import { writeRecord } from '../../../shared/files/write-record.ts';
import { withLock } from '../../../shared/files/with-lock.ts';
import { FINISH_ITEM, type Review } from '../review/read-finish-review.ts';
import type { Selection } from '../roles/select-worker.ts';
import type { Use } from '../hybrid/uses.ts';
import type { Folder, Landing } from '../worker/job-folder.ts';

export const CAPACITY = 4;

const SECOND_MS = 1000;
// The clock may be set by some seconds around a restart, so a job written that close to it is
// lost only once its controller is seen gone.
const CLOCK_MARGIN_MS = 60000;
const LOST = 'The machine restarted while this worker ran. Its folder, when the result names one, '
  + 'holds what it left. Start the job again.';

export const NATIVE_ROLE = 'mcp-operator';

// A job's folder, recorded at its start, with what its landing read once it ended.
type Recorded = Folder & Partial<Landing>;

interface Request {
  readonly review?: Review;
  readonly use?: Use;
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
  readonly content?: string;
  readonly generation: number;
}

interface Replacement {
  readonly selection: Selection;
  readonly modelFallback: { readonly model: string; readonly reason: string };
}

interface Change {
  readonly transmit?: () => void;
  readonly sent?: true;
  readonly proposalFolder?: string;
  readonly state: 'running' | 'completed' | 'failed' | 'cancelled' | 'unknown';
  readonly generation: number;
  readonly text?: string;
  // The patch that came with a proposing worker's questions.
  readonly preview?: string;
  readonly verdict?: string;
  readonly thread?: string;
  readonly shortened?: boolean;
  // Omitted preserves the recorded folder. Explicit undefined removes it from the JSON.
  readonly folder?: Recorded | undefined;
}

export interface Job extends Request {
  readonly sent?: true;
  readonly proposalFolder?: string;
  readonly id: string;
  readonly state: 'reserved' | Change['state'];
  // Native children are identified by thread, never by the short-lived hook process.
  readonly pid?: number;
  readonly started: number;
  readonly updated: number;
  readonly text?: string;
  readonly preview?: string;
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
  const { failedStarts, ...saved } = readSettled(directory);

  return failedStarts === undefined ? saved : {
    ...saved, jobs: [...saved.jobs, ...failedStarts].sort((a, b) => a.started - b.started),
  };
}

// The jobs that keep their launch, and those whose failed start was refunded.
export function splitByCharge(directory: string): {
  readonly charged: readonly Job[]; readonly refunded: readonly Job[];
} {
  const { jobs, failedStarts = [] } = readSettled(directory);

  return { charged: jobs, refunded: failedStarts };
}

function readSettled(directory: string): Saved {
  const current = readLedger(directory);

  return current.refund === undefined ? current
    : withLock(directory, () => recover(directory, readLedger(directory)));
}

// A stop must be durable before settlement attempts any pending refund.
export function nativeJobs(directory: string): readonly Job[] {
  return readLedger(directory).jobs.filter(isNativeRoute);
}

function isNativeRoute({ route, role }: {
  readonly route?: unknown; readonly role?: unknown;
}): boolean {
  // Older reservations and callers identify the operator by role.
  return route === 'native' || (route === undefined && role === NATIVE_ROLE);
}

function isRefund(job: unknown): job is Job {
  return isJob(job) && (job.state === 'failed'
    || (job.state === 'cancelled' && job.role === 'claude' && job.sent !== true));
}

function readLedger(directory: string): Saved {
  const file = ledger(directory);

  if (!existsSync(file)) {
    return { format: 1, jobs: [], denied: 0, repeats: 0 };
  }

  const saved = readRecord(file);
  const { failedStarts, refund } = saved;

  if (saved.format !== 1 || !Array.isArray(saved.jobs) || !saved.jobs.every(isJob)
    || (refund !== undefined && (!isRefund(refund)
      || !saved.jobs.some((job) => job.id === refund.id && job.state === 'reserved')))
    || (failedStarts !== undefined && (!Array.isArray(failedStarts)
      || !failedStarts.every(isRefund)))
    || typeof saved.denied !== 'number' || typeof saved.repeats !== 'number') {
    throw new Error('Invalid Orchestra ledger. Reconcile before launching');
  }

  return {
    format: 1, jobs: saved.jobs, denied: saved.denied, repeats: saved.repeats,
    ...failedStarts === undefined ? {} : { failedStarts },
    ...refund === undefined ? {} : { refund },
  };
}

function isReview(review: unknown): review is Review {
  return isRecord(review) && typeof review.runId === 'string'
    && typeof review.item === 'string' && FINISH_ITEM.test(review.item)
    && typeof review.judgeRow === 'number' && Number.isSafeInteger(review.judgeRow)
    && review.judgeRow > 0 && typeof review.hash === 'string' && /^[a-f0-9]{64}$/u.test(review.hash);
}

function isJob(job: unknown): job is Job {
  return isRecord(job) && typeof job.id === 'string' && typeof job.call === 'string'
    && typeof job.role === 'string' && typeof job.tree === 'string'
    && (job.review === undefined || (job.role === 'diff-reviewer' && isReview(job.review)))
    && typeof job.state === 'string' && typeof job.generation === 'number'
    && ['reserved', 'running', 'completed', 'failed', 'cancelled', 'unknown'].includes(job.state)
    && (job.route === undefined || job.route === 'native')
    && (isNativeRoute(job) ? job.pid === undefined : typeof job.pid === 'number')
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

function needsClock(job: Job): boolean {
  return job.pid !== undefined && job.pid !== process.pid && isPending(job);
}

// A sandbox can deny the boot clock. An unknown boot time cannot release a reservation.
function machineStart(): number | undefined {
  let seconds: number;

  try {
    seconds = os.uptime();
  } catch (error) {
    if (isRecord(error) && ['ERR_SYSTEM_ERROR', 'EPERM', 'EACCES'].includes(String(error.code))) {
      return undefined;
    }

    throw error;
  }

  // A forward clock correction observed since this process started can move the
  // estimated boot past a live controller. Use monotonic time only to veto recovery.
  const now = Date.now();
  const advanced = now - (performance.timeOrigin + performance.now());

  if (!Number.isFinite(seconds) || seconds <= 0 || advanced > CLOCK_MARGIN_MS) {
    return undefined;
  }

  return now - seconds * SECOND_MS;
}

// Fails every job a restart of the machine ended, which no process is left to settle. Each
// keeps its launch and its folder and gives back its place, its paths and its work slot.
export function endLost(directory: string): void {
  const initial = readLedger(directory);

  if (!initial.jobs.some(needsClock)) {
    return;
  }

  const started = machineStart();

  if (started === undefined) {
    return;
  }

  const isLost = (job: Job) => needsClock(job) && job.updated < started
    && (job.updated < started - CLOCK_MARGIN_MS || isOrphaned(job));

  if (!initial.jobs.some(isLost)) {
    return;
  }

  withLock(directory, () => {
    const saved = recover(directory, readLedger(directory));
    const jobs = saved.jobs.map((job): Job => {
      if (!isLost(job)) {
        return job;
      }

      giveBackSlot(job);

      return { ...job, state: 'failed', text: LOST, updated: Date.now() };
    });

    writeRecord(ledger(directory), { ...saved, jobs });
  });
}

// A slot whose work another session took since, or whose record cannot be read, has nothing
// left to give back, and keeps no other job of the ledger waiting.
function giveBackSlot({ slot, pid }: Job): void {
  if (slot === undefined) {
    return;
  }

  try {
    workSlot(slot, 'finish', pid);
  } catch {
    // The pid it leaves behind is of a process from before the restart.
  }
}

export function reserve(directory: string, request: Request): Admission {
  endLost(directory);

  return withLock(directory, () => {
    const saved = recover(directory, readLedger(directory));
    const { jobs } = saved;
    const { review } = request;
    const matches = (job: Job) => job.call === request.call || (review !== undefined
      && job.review?.runId === review.runId && job.review.item === review.item
      && job.review.hash === review.hash);
    const old = jobs.find(matches) ?? saved.failedStarts?.find(matches);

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
    const isWriter = request.role === 'builder' || request.role === 'finisher'
      || request.use === 'hands';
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
    const job: Job = {
      ...request, limit, id, ...pid === undefined ? { route: 'native' } : { pid },
      state: 'reserved',
      started: Date.now(), updated: Date.now(),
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
    const saved = recover(directory, readLedger(directory));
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
    const current = readLedger(directory);
    const saved = recover(directory, current);

    if (current.refund?.id === id) {
      return change.state === current.refund.state
        && change.generation === current.refund.generation;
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

    const { transmit, ...fields } = change;

    if (change.state !== 'running') {
      transmit?.();
    }

    // Finding a missing controller is no evidence the job ran after the last reboot.
    const seen = change.state === 'unknown' && old.pid !== undefined ? old.updated : Date.now();
    const updated = { ...old, ...fields, updated: seen };

    if ((old.slot !== undefined || old.role === 'claude')
      && old.state === 'reserved' && isRefund(updated)) {
      return refundStart(directory, saved, updated) !== undefined;
    }

    if (old.slot !== undefined && old.pid !== undefined
      && change.state !== 'running' && change.state !== 'unknown'
      && !workSlot(old.slot, 'finish', old.pid)) {
      return false;
    }

    const jobs = saved.jobs.map((job) => job.id === id ? updated : job);

    writeRecord(ledger(directory), { ...saved, jobs });

    // Persist the charge first. A refusal before sending restores the reservation.
    if (change.state === 'running' && transmit !== undefined) {
      try {
        transmit();
      } catch (error) {
        writeRecord(ledger(directory), saved);

        throw error;
      }
    }

    return true;
  });
}

// End a native reservation whose spawn failed in the parent's rollout or whose child was
// interrupted before it bound. The job leaves the pending places and keeps its launch.
export function endReservation(directory: string, id: string, change: {
  readonly generation: number; readonly state: 'failed' | 'cancelled'; readonly text?: string;
}): boolean {
  return withLock(directory, () => {
    const saved = recover(directory, readLedger(directory));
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

  if (job === undefined) {
    return undefined;
  }

  const { pid, slot } = job;
  const retired = {
    format: saved.format, denied: saved.denied, repeats: saved.repeats,
    jobs: saved.jobs.filter((entry) => entry.id !== id),
    failedStarts: [...saved.failedStarts ?? [], failed],
  };

  if (slot === undefined) {
    writeRecord(ledger(root), retired);

    return retired;
  }

  const directory = workDirectory(slot.store);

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
