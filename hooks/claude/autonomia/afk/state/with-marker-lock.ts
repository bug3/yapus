import { closeSync, openSync, rmSync, statSync } from 'node:fs';

// A holder only reads and writes a few small files; a lock this old was left
// by a process that died holding it.
export const STALE_LOCK_MS = 10000;

const LOCK_SUFFIX = '.lock';
const RETRY_MS = 20;
const EXISTS = 'EEXIST';

// Runs action while no other process reads and changes the marker that a run
// is active: a lock file beside it, created where none stands and removed
// after, which a later caller waits for and takes over once it is older than
// STALE_LOCK_MS. A start's check and write of the marker and an end's check
// and removal of it each run under it, so an end never removes a marker a
// start has just taken. Limit: as with the finish check's lock, two callers
// that find it stale in the same moment can both go ahead.
export function withMarkerLock<Result>(marker: string, action: () => Result): Result {
  const lock = `${ marker }${ LOCK_SUFFIX }`;

  takeLock(lock);

  try {
    return action();
  } finally {
    rmSync(lock, { force: true });
  }
}

function takeLock(lock: string): void {
  for (;;) {
    try {
      closeSync(openSync(lock, 'wx'));

      return;
    } catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === EXISTS)) {
        throw error;
      }
    }

    if (isStale(lock)) {
      rmSync(lock, { force: true });
    } else {
      sleep(RETRY_MS);
    }
  }
}

// Whether the lock is gone or older than STALE_LOCK_MS.
function isStale(lock: string): boolean {
  const stat = statSync(lock, { throwIfNoEntry: false });

  return stat === undefined || Date.now() - stat.mtimeMs > STALE_LOCK_MS;
}

function sleep(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT)), 0, 0, ms);
}
