import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { TestContext } from 'node:test';
import {
  getRestorePointRef,
} from '../../../../../../hooks/claude/autonomia/afk/restore-point/get-restore-point-ref.ts';
import {
  recordRestorePoint,
} from '../../../../../../hooks/claude/autonomia/afk/restore-point/record-restore-point.ts';
import {
  writeRestorePoint,
} from '../../../../../../hooks/claude/autonomia/afk/restore-point/write-restore-point.ts';
import {
  getActiveMarkerPath,
} from '../../../../../../hooks/claude/shared/afk/state/get-run-state-path.ts';
import type { Input } from '../../../../../../hooks/claude/autonomia/afk/stop/get-stop-answer.ts';
import {
  type AfkRun,
  type AfkRunOptions,
  makeAfkRun,
} from '../../../shared/afk/helpers/make-afk-run.ts';

const SECOND_MS = 1000;

// An active run with a tracked file, its restore point recorded and the
// marker that a run is active on the machine, naming the state directory, as
// a run stands after its start.
export function makeStopRun(t: TestContext, options: AfkRunOptions = {}): AfkRun {
  const run = makeAfkRun(t, { files: [{ path: 'tracked.txt', text: 'start\n' }], ...options });
  const marker = getActiveMarkerPath(run.pluginDataDir);

  writeRestorePoint(
    run.state.runDirectory,
    recordRestorePoint(run.projectRoot, getRestorePointRef(run.state.runId)),
  );
  mkdirSync(dirname(marker), { recursive: true });
  writeFileSync(marker, `${ run.dataDir }\n`);

  return run;
}

// The hook's input for a Stop of the run's session at the ISO time, with the
// input's fields replaced by the given ones.
export function getStopInput(run: AfkRun, time: string, fields: object = {}): Input {
  const stop = {
    session_id: run.sessionId,
    hook_event_name: 'Stop',
    permission_mode: 'default',
    stop_hook_active: false,
    background_tasks: [],
    ...fields,
  };

  return {
    stdinText: JSON.stringify(stop),
    pluginDataDir: run.pluginDataDir,
    dataDir: run.dataDir,
    env: process.env,
    time,
  };
}

// The ISO time one second after the run's deadline.
export function getPastDeadline(run: AfkRun): string {
  return new Date(Date.parse(run.state.deadline) + SECOND_MS).toISOString();
}
