import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import {
  getAfkDirectory,
  getRunDirectory,
  getRunId,
  IGNORE_ALL,
  IGNORE_FILE,
} from '../../../../../../hooks/claude/delegator/afk/state/get-run-directory.ts';
import type {
  RunState,
} from '../../../../../../hooks/claude/delegator/afk/state/read-run-state.ts';
import {
  writeRunState,
} from '../../../../../../hooks/claude/delegator/afk/state/write-run-state.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';
import { makeTempFiles, type TempFile } from '../../../../../helpers/make-temp-repo.ts';
import { runGit } from '../../../../../helpers/run-git.ts';

export const SESSION_ID = 'afk-session';

const HOUR_MS = 60 * 60 * 1000;
const RUN_HOURS = 12;

export interface AfkRun {
  readonly projectRoot: string;
  readonly dataDir: string;
  readonly sessionId: string;
  readonly state: RunState;
}

export interface AfkRunOptions {
  // Files committed in the repository's first commit.
  readonly files?: readonly TempFile[];
  // Values that replace the state's.
  readonly state?: Partial<RunState>;
}

// The state of an active run of the session in the project, started at the
// ISO time with a deadline 12 hours later: no record directory, no plan, no
// text, billed on the subscription, nested sessions on.
export function getRunState(projectRoot: string, sessionId: string, startedAt: string): RunState {
  return {
    runDirectory: getRunDirectory(projectRoot, sessionId, startedAt),
    projectRoot,
    recordDirectory: undefined,
    runId: getRunId(startedAt),
    startedAt,
    deadline: new Date(Date.parse(startedAt) + RUN_HOURS * HOUR_MS).toISOString(),
    plan: undefined,
    planSource: 'none',
    text: undefined,
    billing: { authMethod: 'claude.ai', apiProvider: 'firstParty' },
    nestedSessions: true,
    launchesBefore: 0,
    unchangedStops: 0,
    endedAt: undefined,
    endReason: undefined,
  };
}

// A temporary git repository whose first commit holds the files, with an
// active run of SESSION_ID started now: the run's state in a temporary data
// dir, naming a decision record directory in a temporary directory that does
// not exist until the first row, and its empty run directory, which the
// ignore file of the directory of runs keeps out of git. Every directory is
// removed when the test ends.
export function makeAfkRun(t: TestContext, options: AfkRunOptions = {}): AfkRun {
  const projectRoot = makeTempFiles(t, options.files ?? []);
  const dataDir = makeTempDir(t);
  const state = {
    ...getRunState(projectRoot, SESSION_ID, new Date().toISOString()),
    recordDirectory: join(makeTempDir(t), 'decisions'),
    ...options.state,
  };

  runGit(['add', '--all'], projectRoot);
  runGit(['commit', '--quiet', '--allow-empty', '--message', 'start'], projectRoot);
  mkdirSync(state.runDirectory, { recursive: true });
  writeFileSync(join(getAfkDirectory(projectRoot), IGNORE_FILE), IGNORE_ALL);
  writeRunState(dataDir, SESSION_ID, state);

  return { projectRoot, dataDir, sessionId: SESSION_ID, state };
}
