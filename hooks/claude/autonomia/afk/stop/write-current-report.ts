import { join } from 'node:path';
import { getFirstLine } from '../../../../shared/get-first-line.ts';
import type { Target } from '../../../../shared/settings/get-target.ts';
import { writeReport } from '../report/write-report.ts';
import { RUN_FILES } from '../../../../shared/afk/get-run-directory.ts';
import { type EndReason, readRunState } from '../../../shared/afk/state/read-run-state.ts';
import { readRestorePoint } from '../../../../shared/afk/restore/read-restore-point.ts';

// The report of a run that goes on: written with its head, not written with
// the first line of why, or left alone because the run has ended or another
// run took the session's state since the stop began.
export type CurrentReport =
  | { readonly kind: 'written'; readonly head: string }
  | { readonly kind: 'unreported'; readonly cause: string }
  | { readonly kind: 'ended' };

// The run whose report is written, the environment the report reads the
// default branches with, and the end the report gives a run that goes on, if
// any.
export interface CurrentRun {
  readonly runId: string;
  readonly env: NodeJS.ProcessEnv;
  readonly endReason?: Extract<EndReason, 'time-limit'>;
}

// Writes the report of the session's run as it stands, so a turn that ends
// at a stop the hook lets through, or one that never comes back, leaves the
// latest report behind. The state is read again first, since a finish check
// can run for many minutes: a run ended meanwhile keeps the report its end
// wrote. A run past its deadline that a background subagent keeps active
// gives its end, time-limit, so the report says the time limit has
// passed; the state keeps the run active. A report reads git, the default
// branches with the run's env, and throws on its failure, which a stop must
// not fail on, so the cause is returned.
export function writeCurrentReport(target: Target, run: CurrentRun): CurrentReport {
  const { runId, env, endReason } = run;
  const read = readRunState(target.dataDir, target.sessionId);

  if (read.kind !== 'run' || read.state.runId !== runId || read.state.endedAt !== undefined) {
    return { kind: 'ended' };
  }

  const { state } = read;

  try {
    const point = readRestorePoint(join(state.runDirectory, RUN_FILES.refs));

    // As command/words/end-run.ts gives it: the commit HEAD named at the
    // handover, or with no commit then the index commit.
    const report = writeReport(
      { ...state, endReason },
      { commit: point.head ?? point.index, workTree: point.workingTree, branch: point.branch },
      env,
    );

    return { kind: 'written', head: report.head };
  } catch (error) {
    return { kind: 'unreported', cause: getFirstLine(error) };
  }
}
