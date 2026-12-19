import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { isRecord } from '../../../../shared/is-record.ts';
import type { Target } from '../../../../shared/settings/get-target.ts';
import { getSettingPath, type Leaf } from '../../../../shared/settings/resolve-setting.ts';
import { readRunState } from '../../../shared/afk/state/read-run-state.ts';
import { writeRunState } from '../state/write-run-state.ts';

// What the last blocked stop of the session saw, beside the run state: the
// session's afk-stop.json, at the path getSettingPath gives. The finish
// command the model runs between stops rewrites finish-results.json, so the
// stop keeps its own.
export const LAST_STOP: Leaf = { plugin: 'autonomia', name: 'afk-stop.json' };

interface LastStop {
  readonly runId: string;
  // The tree stamp and the finish results the stop saw, as one text.
  readonly seen: string;
}

// Counts the blocked stops in a row whose tree stamp and finish results
// equal those of the stop before, this one included, keeps the count in the
// run state's unchangedStops and returns it: 0 when something changed or
// this is the run's first blocked stop. The state is read again just
// before it is written, so an end written since is kept.
export function countUnchangedStops(target: Target, runId: string, seen: string): number {
  const { dataDir, sessionId } = target;
  const path = getSettingPath(dataDir, LAST_STOP, sessionId);
  const last = readLastStop(path);
  const read = readRunState(dataDir, sessionId);
  const isRun = read.kind === 'run' && read.state.runId === runId
    && read.state.endedAt === undefined;
  const isUnchanged = last?.runId === runId && last.seen === seen;
  const count = isRun && isUnchanged ? read.state.unchangedStops + 1 : 0;
  const lastStop: LastStop = { runId, seen };

  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${ JSON.stringify(lastStop) }\n`);

  if (isRun) {
    writeRunState(dataDir, sessionId, { ...read.state, unchangedStops: count });
  }

  return count;
}

// Starts the count again at a stop the run waits at: removes the session's
// afk-stop.json and sets the run state's unchangedStops to 0, so the first
// blocked stop after the wait counts as the first. The state is read again
// just before it is written, so an end written since is kept; a run that is
// not this one or has ended is left as it is. An afk-stop.json that cannot be
// removed, or a run state that cannot be read or written, throws.
export function resetUnchangedStops(target: Target, runId: string): void {
  const { dataDir, sessionId } = target;

  rmSync(getSettingPath(dataDir, LAST_STOP, sessionId), { force: true });

  const read = readRunState(dataDir, sessionId);

  if (read.kind === 'run' && read.state.runId === runId && read.state.endedAt === undefined) {
    writeRunState(dataDir, sessionId, { ...read.state, unchangedStops: 0 });
  }
}

// The last stop the file holds, or undefined when there is none or it is
// not of its form; a file that exists but cannot be read throws.
function readLastStop(path: string): LastStop | undefined {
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

  return isRecord(value) && typeof value.runId === 'string' && typeof value.seen === 'string'
    ? { runId: value.runId, seen: value.seen }
    : undefined;
}
