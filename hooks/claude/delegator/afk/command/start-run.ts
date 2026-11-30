import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { getFirstLine } from '../../../../shared/get-first-line.ts';
import { LIMIT } from '../../settings/read-limit.ts';
import { getSettingPath } from '../../settings/resolve-setting.ts';
import { getRestorePointRef } from '../restore-point/get-restore-point-ref.ts';
import {
  type RestorePoint,
  recordRestorePoint,
} from '../restore-point/record-restore-point.ts';
import { writeRestorePoint } from '../restore-point/write-restore-point.ts';
import {
  getAfkDirectory,
  getRunDirectory,
  getRunId,
  IGNORE_ALL,
  IGNORE_FILE,
} from '../state/get-run-directory.ts';
import { getActiveMarkerPath } from '../state/get-run-state-path.ts';
import type { Billing, RunState } from '../state/read-run-state.ts';
import { writeRunState } from '../state/write-run-state.ts';
import type { PlanChoice } from './read-plan-source.ts';

// The run's launch limit, above the 60 of a session, so a run of many slices
// does not hand back for want of subagents.
export const RUN_LAUNCH_LIMIT = 200;

const HOUR_MS = 60 * 60 * 1000;

type RecordedPoint =
  | { readonly kind: 'point'; readonly point: RestorePoint }
  | { readonly kind: 'failure'; readonly detail: string };

export interface RunStart {
  readonly dataDir: string;
  readonly sessionId: string;
  readonly projectRoot: string;
  readonly startedAt: string;
  readonly hours: number;
  readonly nestedSessions: boolean;
  readonly text: string | undefined;
  readonly billing: Billing;
  readonly plan: PlanChoice;
}

export type StartedRun =
  | { readonly kind: 'started'; readonly state: RunState; readonly point: RestorePoint }
  | { readonly kind: 'failure'; readonly detail: string };

// Starts the run: the run directory, kept out of git by the ignore file of
// the directory of runs, the restore point under refs/yapus/afk/<run id> and
// its refs.json, the session's launch limit, the run state and the marker
// that a run is active on the machine. When the restore point cannot be
// recorded the run directory is removed and only the ignore file stays.
export function startRun(start: RunStart): StartedRun {
  const { dataDir, sessionId, projectRoot, startedAt } = start;
  const runId = getRunId(startedAt);
  const runDirectory = getRunDirectory(projectRoot, sessionId, startedAt);

  writeIgnoreFile(projectRoot);
  mkdirSync(runDirectory, { recursive: true });

  const point = recordPoint(projectRoot, runId, runDirectory);

  if (point.kind === 'failure') {
    return point;
  }

  writeRestorePoint(runDirectory, point.point);
  writeLaunchLimit(dataDir, sessionId);

  const state: RunState = {
    runDirectory,
    projectRoot,
    runId,
    startedAt,
    deadline: new Date(Date.parse(startedAt) + Math.round(start.hours * HOUR_MS)).toISOString(),
    plan: start.plan.plan,
    planSource: start.plan.planSource,
    text: start.text,
    billing: start.billing,
    nestedSessions: start.nestedSessions,
    launchLimit: RUN_LAUNCH_LIMIT,
    unchangedStops: 0,
    endedAt: undefined,
    endReason: undefined,
  };

  writeRunState(dataDir, sessionId, state);
  writeFileSync(getActiveMarkerPath(dataDir), '');

  return { kind: 'started', state, point: point.point };
}

// The ignore file is written only when it is missing, so the person's own
// edit of it stays; it ignores itself too, so the restore point holds no run.
function writeIgnoreFile(projectRoot: string): void {
  const path = join(getAfkDirectory(projectRoot), IGNORE_FILE);

  if (!existsSync(path)) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, IGNORE_ALL);
  }
}

function recordPoint(projectRoot: string, runId: string, runDirectory: string): RecordedPoint {
  try {
    return { kind: 'point', point: recordRestorePoint(projectRoot, getRestorePointRef(runId)) };
  } catch (error) {
    rmSync(runDirectory, { recursive: true, force: true });

    return {
      kind: 'failure',
      detail: `cannot record the restore point: ${ getFirstLine(error) }; the run did not start`,
    };
  }
}

function writeLaunchLimit(dataDir: string, sessionId: string): void {
  const path = getSettingPath(dataDir, LIMIT.name, sessionId);

  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${ String(RUN_LAUNCH_LIMIT) }\n`);
}
