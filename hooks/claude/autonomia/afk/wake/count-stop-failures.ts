import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { isRecord } from '../../../../shared/is-record.ts';
import type { Target } from '../../../../shared/settings/get-target.ts';
import { getSettingPath, type Leaf } from '../../../../shared/settings/resolve-setting.ts';

// The count of the session's turns in a row that an API error ended
// (StopFailure) during one run, beside the run state: the session's
// afk-stop-failures.json, at the path getSettingPath gives. Its absence is
// no failure; every Stop of the session removes it.
export const FAILURES: Leaf = { plugin: 'autonomia', name: 'afk-stop-failures.json' };

const STAGING_SUFFIX = '.new';

export interface StopFailures {
  readonly runId: string;
  readonly failures: number;
  // The ISO time of the failure that wrote the count, so a wake tells its
  // own write from a later one of the same count after a Stop's reset.
  readonly failedAt: string;
}

// Adds this failure, at the ISO time failedAt, to the run's count and
// returns the count, this failure included: 1 when the file holds no count
// or the count of another run. Returns undefined when the file cannot be
// read or written.
export function countStopFailures(
  target: Target,
  runId: string,
  failedAt: string,
): number | undefined {
  const path = getFailuresPath(target);

  try {
    const last = readFailures(path);
    const failures = last?.runId === runId ? last.failures + 1 : 1;
    const count: StopFailures = { runId, failures, failedAt };
    // Written beside the file and renamed over it, so the wake that reads the
    // count while another failure writes it sees the old count or the new
    // one; the process id keeps two writers' files apart.
    const staging = `${ path }.${ String(process.pid) }${ STAGING_SUFFIX }`;

    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(staging, `${ JSON.stringify(count) }\n`);
    renameSync(staging, path);

    return failures;
  } catch {
    return undefined;
  }
}

// The session's count, or undefined when there is none or the file holds
// something else; a file that exists but cannot be read throws.
export function readStopFailures(target: Target): StopFailures | undefined {
  return readFailures(getFailuresPath(target));
}

// Removes the session's count, at every Stop, and never throws, so the stop's
// answer stands. A count that cannot be removed stays: a wake that waits
// rereads the write it made, and a later failure adds to the count.
export function resetStopFailures(target: Target): void {
  try {
    rmSync(getFailuresPath(target), { force: true });
  } catch {
    // The count is left.
  }
}

function getFailuresPath({ dataDir, sessionId }: Target): string {
  return getSettingPath(dataDir, FAILURES, sessionId);
}

function readFailures(path: string): StopFailures | undefined {
  let text: string;

  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return undefined;
    }

    throw error;
  }

  let value: unknown;

  try {
    value = JSON.parse(text);
  } catch {
    return undefined;
  }

  return isRecord(value) && typeof value.runId === 'string' && isCount(value.failures)
    && typeof value.failedAt === 'string'
    ? { runId: value.runId, failures: value.failures, failedAt: value.failedAt }
    : undefined;
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}
