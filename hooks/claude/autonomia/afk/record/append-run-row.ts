import { appendFileSync, closeSync, openSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { RUN_FILES } from '../../../../shared/afk/get-run-directory.ts';
import type { RunRow } from '../state/run-row-kinds.ts';
import { readRunRows, type StoredRow } from '../../../shared/afk/record/read-run-rows.ts';

// A row of each kind before it is numbered and timed.
type Unnumbered<Row> = Row extends RunRow ? Omit<Row, 'n' | 'time'> : never;

export type NewRow = Unnumbered<RunRow>;

// Appends the row, numbered one past the highest row of the record and of
// the rows appended before it under the same lock, and returns its number.
export type AppendRow = (row: NewRow, time: string) => number;

const LOCK_SUFFIX = '.lock';
const LOCK_WAIT_MS = 5000;
// A writer holds the lock for one read and a few appends; a lock this old was
// left by a writer that died. It is below the wait, so a dead writer's lock
// delays the next write and never fails it.
const LOCK_STALE_MS = 2000;
const RETRY_MS = 10;
const EXISTS = 'EEXIST';
const PAUSE = new Int32Array(new SharedArrayBuffer(4));

// Appends the row to the run's record.jsonl as one JSON line, numbered one
// past the highest number in the file and timed at the ISO time, and returns
// its number. A lock file beside the record keeps writers in other processes
// from giving two rows one number. Limit: the takeover of a stale lock is a
// check and then a removal, so when a writer dies holding the lock, two
// writers that find it stale in the same moment can both go ahead, and a
// writer that outlived LOCK_STALE_MS removes its successor's lock.
export function appendRunRow(runDirectory: string, row: NewRow, time: string): number {
  return writeRunRows(runDirectory, (append) => append(row, time));
}

// Appends the row as appendRunRow does only while the record holds fewer
// rows of its kind than the limit, read and appended under the one lock, so
// that two writers never both take the last of the limit; returns its
// number, or undefined when the limit is reached and nothing is appended.
export function appendRunRowWithin(
  runDirectory: string,
  row: NewRow,
  bound: { readonly time: string; readonly limit: number },
): number | undefined {
  const { time, limit } = bound;

  return writeRunRows(runDirectory, (append, rows) => {
    const count = rows.filter(({ kind }) => kind === row.kind).length;

    return count < limit ? append(row, time) : undefined;
  });
}

// Runs the write on the record's rows as they stand, holding the record's
// lock around the read and every row the write appends, so that what the
// write decides from the rows still holds when its rows are appended.
export function writeRunRows<Written>(
  runDirectory: string,
  write: (append: AppendRow, rows: readonly StoredRow[]) => Written,
): Written {
  const path = join(runDirectory, RUN_FILES.record);
  const lock = `${ path }${ LOCK_SUFFIX }`;

  takeLock(lock);

  try {
    const rows = readRunRows(runDirectory);
    let last = Math.max(0, ...rows.map((stored) => stored.n));

    return write((row, time) => {
      last += 1;
      appendFileSync(path, `${ JSON.stringify({ n: last, time, ...row }) }\n`);

      return last;
    }, rows);
  } finally {
    rmSync(lock, { force: true });
  }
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
    + 'remove it when no afk hook or record runs');
}
