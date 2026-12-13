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
import { makeStateDirs } from '../../../../../helpers/state/make-state-dirs.ts';

export const SESSION_ID = 'afk-session';

const HOUR_MS = 60 * 60 * 1000;
const RUN_HOURS = 12;
const WORKTREE = 'worktree';

export interface AfkRun {
  readonly projectRoot: string;
  // The linked worktree the run works in, or the project root.
  readonly workRoot: string;
  // The state directory, which holds the run state.
  readonly dataDir: string;
  // The plugin's data directory the run state records, apart from the state
  // directory.
  readonly pluginDataDir: string;
  // The environment the run's hooks run with, whose CLAUDE_PLUGIN_DATA and
  // CLAUDE_CONFIG_DIR resolve to the state directory.
  readonly env: NodeJS.ProcessEnv;
  readonly sessionId: string;
  readonly state: RunState;
}

export interface AfkRunOptions {
  // Files committed in the repository's first commit.
  readonly files?: readonly TempFile[];
  // The branch of a linked worktree, made at the first commit in a temporary
  // directory apart from the repository, that the run takes as its work root.
  readonly worktreeBranch?: string;
  // Values that replace the state's.
  readonly state?: Partial<RunState>;
}

// The state of an active run of the session in the project, started at the
// ISO time with a deadline 12 hours later: no record directory, no plan, no
// text, billed on the subscription, nested sessions on, no API steps, and a
// plugin data directory beside the project that no file holds.
export function getRunState(projectRoot: string, sessionId: string, startedAt: string): RunState {
  return {
    runDirectory: getRunDirectory(projectRoot, sessionId, startedAt),
    projectRoot,
    workRoot: projectRoot,
    pluginDataDir: `${ projectRoot }-plugin-data`,
    recordDirectory: undefined,
    runId: getRunId(startedAt),
    startedAt,
    deadline: new Date(Date.parse(startedAt) + RUN_HOURS * HOUR_MS).toISOString(),
    plan: undefined,
    planSource: 'none',
    text: undefined,
    billing: { authMethod: 'claude.ai', apiProvider: 'firstParty' },
    nestedSessions: true,
    apiSteps: 0,
    launchesBefore: 0,
    unchangedStops: 0,
    endedAt: undefined,
    endReason: undefined,
  };
}

// A temporary git repository whose first commit holds the files, with an
// active run of SESSION_ID started now: the run's state in the state
// directory of a temporary configuration directory, naming the plugin data
// directory that resolves to it and a
// decision record directory in a temporary directory that does
// not exist until the first row, and its empty run directory, which the
// ignore file of the directory of runs keeps out of git. With a worktree
// branch the run's work root is a linked worktree on that branch, and its
// state and run directory stay in the repository. Every directory is removed
// when the test ends.
export function makeAfkRun(t: TestContext, options: AfkRunOptions = {}): AfkRun {
  const projectRoot = makeTempFiles(t, options.files ?? []);
  const { pluginDataDir, stateDirectory: dataDir, env } = makeStateDirs(t, {
    plugin: 'delegator',
    origin: 'inline',
  });
  const workRoot = options.worktreeBranch === undefined
    ? projectRoot
    : join(makeTempDir(t), WORKTREE);
  const state = {
    ...getRunState(projectRoot, SESSION_ID, new Date().toISOString()),
    workRoot,
    pluginDataDir,
    recordDirectory: join(makeTempDir(t), 'decisions'),
    ...options.state,
  };

  runGit(['add', '--all'], projectRoot);
  runGit(['commit', '--quiet', '--allow-empty', '--message', 'start'], projectRoot);

  if (options.worktreeBranch !== undefined) {
    runGit(['worktree', 'add', '--quiet', '-b', options.worktreeBranch, workRoot], projectRoot);
  }

  mkdirSync(state.runDirectory, { recursive: true });
  writeFileSync(join(getAfkDirectory(projectRoot), IGNORE_FILE), IGNORE_ALL);
  writeRunState(dataDir, SESSION_ID, state);

  return {
    projectRoot,
    workRoot,
    dataDir,
    pluginDataDir: state.pluginDataDir,
    env,
    sessionId: SESSION_ID,
    state,
  };
}
