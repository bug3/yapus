import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { afkPlaces } from '../../../../../hooks/codex/autonomia/afk/afk-places.ts';
import { markRepository } from '../../../../../hooks/codex/autonomia/afk/mark-repository.ts';
import type { Hook } from '../../../../../hooks/codex/session/read-hook.ts';
import {
  getRestorePointRef,
} from '../../../../../hooks/claude/autonomia/afk/restore-point/get-restore-point-ref.ts';
import {
  writeRunState,
} from '../../../../../hooks/claude/autonomia/afk/state/write-run-state.ts';
import {
  readRunState,
  type RunState,
} from '../../../../../hooks/claude/shared/afk/state/read-run-state.ts';
import {
  getAfkDirectory,
  IGNORE_ALL,
  IGNORE_FILE,
} from '../../../../../hooks/shared/afk/get-run-directory.ts';
import {
  recordRestorePoint,
} from '../../../../../hooks/shared/afk/restore/record-restore-point.ts';
import { writeRestorePoint } from '../../../../../hooks/shared/afk/restore/write-restore-point.ts';
import {
  type AfkRun,
  getRunState,
} from '../../../../hooks/claude/shared/afk/helpers/make-afk-run.ts';
import { makeTempDir } from '../../../../helpers/make-temp-dir.ts';
import { makeTempFiles } from '../../../../helpers/make-temp-repo.ts';
import { runGit } from '../../../../helpers/run-git.ts';
import { SESSION } from './make-place.ts';

const REPOSITORY_MARKER = 'yapus-codex-afk';

export const GOALS = [{ id: 'G1', text: 'finish the parser' }] as const;

export interface CodexRun {
  readonly hook: Hook;
  readonly run: AfkRun;
  readonly marker: string;
  readonly repositoryMarker: string;
}

// An active run of SESSION started at the ISO time in a repository with a
// tracked file, as a Codex start leaves it: its state in Codex's state
// directory, which is also its plugin data directory, its restore point, the
// afk-active marker and the repository marker naming it; and the hook of a
// Stop of the session.
export function makeCodexRun(t: TestContext, startedAt = new Date().toISOString()): CodexRun {
  const home = makeTempDir(t);
  const env = { HOME: home, PATH: process.env.PATH };
  const { stateDir, marker } = afkPlaces(env);
  const projectRoot = makeTempFiles(t, [{ path: 'tracked.txt', text: 'start\n' }]);
  const state = {
    ...getRunState(projectRoot, SESSION, startedAt), pluginDataDir: stateDir,
    nestedSessions: false,
  };

  runGit(['add', '--all'], projectRoot);
  runGit(['commit', '--quiet', '--message', 'start'], projectRoot);
  mkdirSync(state.runDirectory, { recursive: true });
  writeFileSync(join(getAfkDirectory(projectRoot), IGNORE_FILE), IGNORE_ALL);
  writeRestorePoint(
    state.runDirectory,
    recordRestorePoint(projectRoot, getRestorePointRef(state.runId)),
  );
  writeRunState(stateDir, SESSION, state);
  writeFileSync(marker, `${ stateDir }\n`);
  markRepository(projectRoot, env, {
    id: state.runId, root: projectRoot, session: SESSION, deadline: state.deadline,
  });

  return {
    hook: {
      env,
      input: {
        session_id: SESSION, turn_id: 'turn-1', hook_event_name: 'Stop', cwd: projectRoot,
        stop_hook_active: false, last_assistant_message: 'done',
      },
      plugin: 'autonomia', version: '2.1.0', dependencies: [], root: projectRoot, home,
      session: SESSION, event: 'Stop', initial: projectRoot, runtime: join(home, 'runtime'),
    },
    run: {
      projectRoot, workRoot: projectRoot, dataDir: stateDir, pluginDataDir: stateDir, env,
      sessionId: SESSION, state,
    },
    marker,
    repositoryMarker: join(projectRoot, '.git', REPOSITORY_MARKER),
  };
}

export function readState(codexRun: CodexRun): RunState {
  const read = readRunState(codexRun.run.dataDir, SESSION);

  assert.ok(read.kind === 'run');

  return read.state;
}
