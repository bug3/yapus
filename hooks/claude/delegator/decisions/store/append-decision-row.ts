import {
  appendFileSync,
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { isRecord } from '../../../../shared/is-record.ts';
import type { NewDecisionRecordRow } from './decision-row-kinds.ts';
import { getMonthFile } from './get-month-file.ts';

// The ignore file of the record directory and its text, which keep the
// record out of git wherever the directory lies.
export const IGNORE_FILE = '.gitignore';

export const IGNORE_ALL = '*\n';

const LOCK_SUFFIX = '.lock';
const LOCK_WAIT_MS = 5000;
// A writer holds the lock for one read and one append; a lock this old was
// left by a writer that died. It is below the wait, so a dead writer's lock
// delays the next write and never fails it.
const LOCK_STALE_MS = 2000;
const RETRY_MS = 10;
const EXISTS = 'EEXIST';
const MISSING = 'ENOENT';
const PAUSE = new Int32Array(new SharedArrayBuffer(4));

// Appends the row to the month file of the time's UTC month in the record
// directory as one JSON line, numbered one past the highest number in that
// file, timed at the time and given the id <YYYY-MM>:<n>, and returns the id.
// The first write creates the directory and its ignore file. A lock file
// beside the month file keeps writers in other processes, sessions of any
// project, from giving two rows one number. Throws when the time is not one
// Date reads, when the directory cannot be written or when the lock stays
// held past the wait. Limit: the takeover of a stale lock is a
// check and then a removal, so when a writer dies holding the lock, two
// writers that find it stale in the same moment can both go ahead, and a
// writer that outlived LOCK_STALE_MS removes its successor's lock. The lock's
// code is a copy of the afk record's in afk/record/append-run-row.ts, since
// afk/record imports this store, so the store imports nothing from afk/.
export function appendDecisionRow(
  directory: string,
  row: NewDecisionRecordRow,
  time: string,
): string {
  const { month, path } = getMonthFile(directory, time);
  const lock = `${ path }${ LOCK_SUFFIX }`;

  makeRecordDirectory(directory);
  takeLock(lock);

  try {
    const text = readMonthFile(path);
    const n = getHighestNumber(text) + 1;
    const id = `${ month }:${ String(n) }`;
    // A writer that died mid-line left no newline; one before the row keeps
    // the row off that torn line, where neither reader nor numbering sees it.
    const start = text === '' || text.endsWith('\n') ? '' : '\n';

    appendFileSync(path, `${ start }${ JSON.stringify({ id, n, time, ...row }) }\n`);

    return id;
  } finally {
    rmSync(lock, { force: true });
  }
}

function makeRecordDirectory(directory: string): void {
  const ignore = join(directory, IGNORE_FILE);

  mkdirSync(directory, { recursive: true });

  if (!existsSync(ignore)) {
    writeFileSync(ignore, IGNORE_ALL);
  }
}

// The month file's text, empty when there is no file.
function readMonthFile(path: string): string {
  try {
    return readFileSync(path, 'utf8');
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === MISSING) {
      return '';
    }

    throw error;
  }
}

// The highest whole number n from 1 on a line of the month file's text, 0
// for none. A line of a kind this version cannot read still holds its
// number, so it counts here although the reader skips it. One line at a time,
// since a spread of every line into one call passes the call stack in a
// month file of some 120,000 rows.
function getHighestNumber(text: string): number {
  return text.split('\n').reduce((highest, line) => Math.max(highest, getNumber(line)), 0);
}

function getNumber(line: string): number {
  let fields: unknown;

  try {
    fields = JSON.parse(line);
  } catch {
    return 0;
  }

  const n = isRecord(fields) ? fields.n : undefined;

  return typeof n === 'number' && Number.isSafeInteger(n) && n >= 1 ? n : 0;
}

// Creates the lock file, waiting while another writer holds it and taking
// over a stale one; throws when it stays held past the wait.
function takeLock(lock: string): void {
  const deadline = Date.now() + LOCK_WAIT_MS;

  while (Date.now() <= deadline) {
    try {
      closeSync(openSync(lock, 'wx'));

      return;
    } catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === EXISTS)) {
        throw error;
      }
    }

    const held = statSync(lock, { throwIfNoEntry: false });

    if (held !== undefined && Date.now() - held.mtimeMs > LOCK_STALE_MS) {
      rmSync(lock, { force: true });
    } else {
      Atomics.wait(PAUSE, 0, 0, RETRY_MS);
    }
  }

  throw new Error(`${ lock } stayed held for ${ String(LOCK_WAIT_MS / 1000) } s; `
    + 'remove it when no session writes the decision record');
}
