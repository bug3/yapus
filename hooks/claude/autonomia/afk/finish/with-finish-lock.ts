import { closeSync, openSync, readFileSync, rmSync, statSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { finishLimits } from '../../../shared/afk/state/finish-limits.ts';
import { RUN_FILES } from '../../../shared/afk/state/get-run-directory.ts';

const LOCK_SUFFIX = '.lock';
const MS_PER_SECOND = 1000;
// What a check takes beside its commands: the tree stamp, the guard's
// judgment of each command and the diff of each review item.
const OVERHEAD_SECONDS = 300;

// The longest a check can take: it kills each command at its limit, and the
// limits add up to at most maxTotalSeconds. A lock this old was left by a
// check that hangs or by a process whose id was reused.
export const LONGEST_CHECK_MS = (finishLimits.maxTotalSeconds + OVERHEAD_SECONDS)
  * MS_PER_SECOND;

// A lock that names no process yet this old was left by a check that died
// between creating it and writing its id.
const EMPTY_STALE_MS = 2000;
const RETRY_MS = 200;
const EXISTS = 'EEXIST';
const MISSING = 'ENOENT';
const NO_PROCESS = 'ESRCH';

type LockState = 'gone' | 'stale' | 'held';

// The lock was taken, its run directory is missing, or another check held it
// past the wait.
type Take = 'taken' | 'missing' | 'busy';

// Runs the check of the run directory while no other process checks it: a
// lock file beside finish-results.json holds the process id of the check
// that runs, and a later check waits until it is gone, its process has ended
// or it is older than any check can take. A check with a time to wait until,
// in epoch milliseconds, gives up then, runs nothing and gives undefined. A
// run directory that does not exist is checked with no lock, as it holds
// nothing to check. Limit: the takeover of a stale lock is a check and then a
// removal, so two checks that find it stale in the same moment can both go
// ahead, and a check that outlived LONGEST_CHECK_MS removes its successor's
// lock.
export async function withFinishLock<Result>(
  runDirectory: string,
  check: () => Promise<Result>,
  waitUntil = Number.POSITIVE_INFINITY,
): Promise<Result | undefined> {
  const lock = `${ join(runDirectory, RUN_FILES.results) }${ LOCK_SUFFIX }`;
  const take = await takeLock(lock, waitUntil);

  if (take === 'busy') {
    return undefined;
  }

  try {
    return await check();
  } finally {
    if (take === 'taken') {
      rmSync(lock, { force: true });
    }
  }
}

// Creates the lock file with this process's id, waiting while another check
// holds it, up to waitUntil, and taking over a stale one.
async function takeLock(lock: string, waitUntil: number): Promise<Take> {
  for (;;) {
    try {
      const fd = openSync(lock, 'wx');

      try {
        writeSync(fd, String(process.pid));
      } finally {
        closeSync(fd);
      }

      return 'taken';
    } catch (error) {
      if (hasCode(error, MISSING)) {
        return 'missing';
      }

      if (!hasCode(error, EXISTS)) {
        throw error;
      }
    }

    switch (getLockState(lock)) {
      case 'gone':
        break;
      case 'stale':
        rmSync(lock, { force: true });
        break;
      case 'held':
        if (Date.now() >= waitUntil) {
          return 'busy';
        }

        await delay(RETRY_MS);
        break;
    }
  }
}

// Gone, when its holder removed it after the try, so it is taken at once;
// stale, when older than LONGEST_CHECK_MS, when it names a process that has
// ended, or when it names none past EMPTY_STALE_MS, as its holder died
// between creating it and writing its id; held otherwise.
function getLockState(lock: string): LockState {
  const stat = statSync(lock, { throwIfNoEntry: false });
  const holder = stat === undefined ? undefined : readHolder(lock);

  if (stat === undefined || holder === undefined) {
    return 'gone';
  }

  const age = Date.now() - stat.mtimeMs;
  const pid = Number(holder);
  const isNamed = Number.isSafeInteger(pid) && pid > 0;
  const isStale = age > LONGEST_CHECK_MS || (isNamed ? hasEnded(pid) : age > EMPTY_STALE_MS);

  return isStale ? 'stale' : 'held';
}

// The lock's text, or undefined when it is gone.
function readHolder(lock: string): string | undefined {
  try {
    return readFileSync(lock, 'utf8');
  } catch (error) {
    if (hasCode(error, MISSING)) {
      return undefined;
    }

    throw error;
  }
}

// Signal 0 checks that the process exists and sends nothing; a process of
// another user answers EPERM and is alive.
function hasEnded(pid: number): boolean {
  try {
    process.kill(pid, 0);

    return false;
  } catch (error) {
    return hasCode(error, NO_PROCESS);
  }
}

function hasCode(error: unknown, code: string): boolean {
  return error instanceof Error && 'code' in error && error.code === code;
}
