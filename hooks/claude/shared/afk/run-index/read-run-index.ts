import {
  appendFileSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { isRecord } from '../../../../shared/is-record.ts';
import { getRunIndexPath } from '../state/get-run-state-path.ts';

const MISSING = 'ENOENT';
const STAGING_SUFFIX = '.new';
// From a run directory to the state root it lies under.
const STATE_ROOT_FROM_RUN = join('..', '..', '..', '..');

// A run started on the machine: the real path of its run directory, its run
// id and its work root when that differs from the state root the run
// directory lies under. A session keeps only its last run's state, so an
// older run of a session is known by its entry alone.
export interface RunIndexEntry {
  readonly runDirectory: string;
  readonly runId: string;
  readonly workRoot?: string;
}

// The runs started on the machine, in the order they started; none when the
// index is missing. A line that is no entry is left out.
export function readRunIndex(dataDir: string): RunIndexEntry[] {
  let text: string;

  try {
    text = readFileSync(getRunIndexPath(dataDir), 'utf8');
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === MISSING) {
      return [];
    }

    throw error;
  }

  return text.split('\n').flatMap((line) => {
    const entry = parseEntry(line);

    return entry === undefined ? [] : [entry];
  });
}

// Adds the run to the index, its run directory as its real path, which must
// exist, and its work root when it names one. One line is appended, so two
// starts at once each keep theirs.
export function addRunToIndex(dataDir: string, run: RunIndexEntry): void {
  const path = getRunIndexPath(dataDir);
  const { runId, workRoot } = run;
  const entry: RunIndexEntry = {
    runDirectory: realpathSync(run.runDirectory),
    runId,
    ...workRoot === undefined ? {} : { workRoot },
  };

  mkdirSync(dirname(path), { recursive: true });
  appendFileSync(path, `${ JSON.stringify(entry) }\n`);
}

// Removes each entry of the run, the real path of its run directory and its
// run id, from the index, keeping every other line as it is; the text goes
// to a file beside the index that is renamed over it. A missing index, or one
// that names the run nowhere, stays as it is.
export function removeRunFromIndex(dataDir: string, run: RunIndexEntry): void {
  const path = getRunIndexPath(dataDir);
  let text: string;

  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === MISSING) {
      return;
    }

    throw error;
  }

  const lines = text.split('\n');
  const kept = lines.filter((line) => {
    const entry = parseEntry(line);

    return entry?.runId !== run.runId || entry.runDirectory !== run.runDirectory;
  });

  if (kept.length === lines.length) {
    return;
  }

  const staging = `${ path }.${ String(process.pid) }${ STAGING_SUFFIX }`;

  writeFileSync(staging, kept.join('\n'));
  renameSync(staging, path);
}

// Whether an entry names the run directory, links resolved, with the run id;
// a run directory that is gone is named by none.
export function isRunIndexed(
  entries: readonly RunIndexEntry[],
  runDirectory: string,
  runId: string,
): boolean {
  let real: string;

  try {
    real = realpathSync(runDirectory);
  } catch {
    return false;
  }

  return entries.some((entry) => entry.runId === runId && entry.runDirectory === real);
}

// The work root of the run in the run directory: the one the last entry that
// names the run directory, links resolved, holds; else the state root the run
// directory <state root>/.yapus/afk/<YYYY-MM>/<name> lies under, as for a run
// whose roots are equal or that started before the index held work roots.
export function getRunWorkRoot(entries: readonly RunIndexEntry[], runDirectory: string): string {
  const stateRoot = resolve(runDirectory, STATE_ROOT_FROM_RUN);
  let real: string;

  try {
    real = realpathSync(runDirectory);
  } catch {
    return stateRoot;
  }

  const entry = entries.findLast((each) => each.runDirectory === real);

  return entry?.workRoot ?? stateRoot;
}

function parseEntry(line: string): RunIndexEntry | undefined {
  let value: unknown;

  try {
    value = JSON.parse(line);
  } catch {
    return undefined;
  }

  if (!isRecord(value)) {
    return undefined;
  }

  const { runDirectory, runId, workRoot } = value;

  if (typeof runDirectory !== 'string' || typeof runId !== 'string') {
    return undefined;
  }

  if (workRoot === undefined) {
    return { runDirectory, runId };
  }

  return typeof workRoot === 'string' ? { runDirectory, runId, workRoot } : undefined;
}
