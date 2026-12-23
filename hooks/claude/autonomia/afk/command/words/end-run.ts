import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { getFirstLine } from '../../../../../shared/get-first-line.ts';
import { countLaunches } from '../../../../shared/gates/launch/admit-launch.ts';
import type { Target } from '../../../../../shared/settings/get-target.ts';
import { getHandoverCommit } from '../../landing/get-handover-commit.ts';
import type { RestorePoint } from '../../report/get-report-facts.ts';
import { writeReport } from '../../report/write-report.ts';
import { getRunName, RUN_FILES } from '../../../../../shared/afk/get-run-directory.ts';
import { isSafeId } from '../../../../../shared/is-safe-id.ts';
import { listSessionRecords } from '../../../../../shared/settings/list-session-records.ts';
import {
  getActiveMarkerPath,
  getRunStatePath,
  LIMIT_RECORD,
} from '../../../../shared/afk/state/get-run-state-path.ts';
import { readRunLink } from '../../../../shared/afk/state/read-run-link.ts';
import {
  type EndReason,
  readRunState,
  type RunState,
} from '../../../../shared/afk/state/read-run-state.ts';
import { withMarkerLock } from '../../state/with-marker-lock.ts';
import { writeRunState } from '../../state/write-run-state.ts';
import { readRestorePoint } from '../../../../../shared/afk/restore/read-restore-point.ts';
import { listSessionIds } from '../get-run-conflict.ts';
import { restoreLaunchLimit } from './record-launch-limit.ts';

export type EndedRun =
  // The session has no run, its run has ended already, or its active run is
  // not the run named.
  | { readonly kind: 'none' }
  | { readonly kind: 'invalid'; readonly path: string }
  | { readonly kind: 'ended'; readonly runName: string; readonly head: string }
  // The run has ended, and its report could not be written.
  | { readonly kind: 'unreported'; readonly runName: string; readonly cause: string };

// The plugin's data directory, which holds the marker that a run is active,
// the ISO time a run ends at, the reason, the environment its report reads
// the default branches with, and the id of the run it ends, undefined for
// whichever run the session has active.
export interface RunEnding {
  readonly pluginDataDir: string;
  readonly time: string;
  readonly endReason: EndReason;
  readonly env: NodeJS.ProcessEnv;
  readonly runId?: string | undefined;
}

// Ends the session's active run at the ISO time for the reason: /afk off and
// /afk undo give off, the Stop hook its own, naming the run it judged, so a
// run of the session started since then is not ended. The run state takes
// the end,
// the session's launch limit is put back as it was before the run, raised by
// the launches the run made so the session keeps the launches it had left,
// unless the person set a limit during the run, which stays as it is; the
// marker that a run is active on the machine goes when no run of any session
// is left active before its deadline at the ending's time, so a run whose
// session died, or a live session's run past its deadline, keeps the marker
// only until its deadline and the next end, and the report is written from
// the run's files and git, the default branches read with the ending's env.
// The run ends before the report is written, so a report that fails leaves no
// run active, and the marker goes after it, so the report reads the run's
// launches in the state directory the marker names, not in one the ending's
// env resolves to. Limit: when another session ends its own run while this
// report is written and no other run is active, it removes the marker, since
// this run's state is ended already, and the report then reads the directory
// the ending's env resolves to.
export function endRun(target: Target, ending: RunEnding): EndedRun {
  const { dataDir, sessionId } = target;
  const { pluginDataDir, time, endReason, env, runId } = ending;
  const read = readRunState(dataDir, sessionId);

  if (read.kind === 'invalid') {
    return { kind: 'invalid', path: read.path };
  }

  if (
    read.kind === 'absent'
    || read.state.endedAt !== undefined
    || (runId !== undefined && read.state.runId !== runId)
  ) {
    return { kind: 'none' };
  }

  const state: RunState = { ...read.state, endedAt: time, endReason };
  const runName = getRunName(state.runDirectory);
  const sessions = listRunSessions(target);

  writeRunState(dataDir, sessionId, state);

  for (const id of sessions) {
    restoreLaunchLimit(dataDir, id, countRunLaunches(dataDir, id, state));
  }

  try {
    return { kind: 'ended', runName, head: writeReport(state, getReportPoint(state), env).head };
  } catch (error) {
    return { kind: 'unreported', runName, cause: getFirstLine(error) };
  } finally {
    removeActiveMarker(target, pluginDataDir, time);
  }
}

// The session and every other one the run went on in or came from: those with
// a launch limit record whose run state is this run's.
function listRunSessions({ dataDir, sessionId }: Target): string[] {
  const statePath = getRunStatePath(dataDir, sessionId);
  const others = listSessionRecords(dataDir)
    .filter(({ id, plugin, name }) => plugin === LIMIT_RECORD.plugin && name === LIMIT_RECORD.name
      && isSafeId(id) && id !== sessionId && getRunStatePath(dataDir, id) === statePath)
    .map(({ id }) => id);

  return [sessionId, ...others];
}

// The launches of the session that are the run's: all of a session the run
// went on in, and those after the handover of the one that started it.
function countRunLaunches(dataDir: string, sessionId: string, state: RunState): number {
  const before = readRunLink(dataDir, sessionId) === undefined ? state.launchesBefore : 0;

  return countLaunches(dataDir, sessionId) - before;
}

// The restore point as the report takes it, with the handover commit.
function getReportPoint(state: RunState): RestorePoint {
  const point = readRestorePoint(join(state.runDirectory, RUN_FILES.refs));

  return { commit: getHandoverCommit(point), workTree: point.workingTree, branch: point.branch };
}

// Removes the marker when no session's state names a run active before its
// deadline at the ISO time, under the marker's lock: a start writes its state
// before it takes the lock to check or write the marker, so a run that starts
// meanwhile is seen and its marker stays. With no plugin data directory there
// is no marker to remove.
function removeActiveMarker(target: Target, pluginDataDir: string, time: string): void {
  const path = getActiveMarkerPath(pluginDataDir);

  if (!existsSync(pluginDataDir)) {
    return;
  }

  withMarkerLock(path, () => {
    if (!hasActiveRun(target, time)) {
      rmSync(path, { force: true });
    }
  });
}

// Whether a session's state names a run active at the ISO time: one without
// an end whose deadline the time is not past, compared strictly as the door
// compares it; a state that cannot be read or parsed names none.
function hasActiveRun(target: Target, time: string): boolean {
  const { dataDir } = target;

  return listSessionIds(dataDir).some((id) => {
    try {
      const read = readRunState(dataDir, id);

      return read.kind === 'run' && read.state.endedAt === undefined
        && Date.parse(time) <= Date.parse(read.state.deadline);
    } catch {
      return false;
    }
  });
}
