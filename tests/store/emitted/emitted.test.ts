import assert from 'node:assert/strict';
import { type SpawnSyncReturns, spawnSync } from 'node:child_process';
import { lstatSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { type TestContext, test } from 'node:test';
import {
  getRecordDirectory,
} from '../../../hooks/claude/shared/decisions/store/get-record-directory.ts';
import { getSessionPath } from '../../../hooks/shared/sessions/get-session-path.ts';
import { makeTempDir } from '../../helpers/make-temp-dir.ts';
import { makeTempRepo } from '../../helpers/make-temp-repo.ts';
import { getGitEnv } from '../../helpers/run-git.ts';
import { makeStateDirs } from '../../helpers/state/make-state-dirs.ts';
import { parseLayout } from '../../repository/store-layout/get-layout-violations.ts';
import { LAYOUT_DIRECTORY, readLayout } from '../../repository/store-layout/read-layout.ts';
import { type BasePaths, findReached, judgeTree } from './judge-tree.ts';
import { listTree } from './list-tree.ts';

const RUN_SH = join(import.meta.dirname, '..', '..', '..', 'hooks', 'run.sh');
const ORDO_PLUGIN = join(import.meta.dirname, '..', '..', '..', 'plugins', 'ordo');
const SUBPROCESS_TIMEOUT_MS = 20000;
const { layout } = parseLayout(readLayout(LAYOUT_DIRECTORY));
const SESSION_ID = 's1';
const ORIGIN = 'inline';
// The base of the declared roots in Claude Code's configuration directory.
const CLAUDE_CONFIG = 'claude-config';

// One case's own directories: HOME, the Claude configuration, the project
// and TMPDIR, each a temporary directory, and the bases of the declared
// roots they give. The Codex home is left out, so its roots are not judged.
interface Place {
  readonly project: string;
  readonly env: NodeJS.ProcessEnv;
  readonly roots: BasePaths;
}

// What a case's writer left: its exit, the collections its new entries
// reach and those its new files alone reach, each in declaration order,
// and the judgments on the whole tree at the end. A directory can match a
// collection whose name is a free file, so only the files tell that each
// write happened.
interface Outcome {
  readonly status: number | null;
  readonly reached: readonly string[];
  readonly reachedByFiles: readonly string[];
  readonly judgments: readonly string[];
}

test('claude/memento/remember leaves the session log and its ignore file', (t) => {
  const operation = 'claude/memento/remember';
  const { configDirectory, env } = makeStateDirs(t, { plugin: 'memento', origin: ORIGIN });
  const place = makePlace(t, { config: configDirectory, env });
  const input = JSON.stringify({ session_id: SESSION_ID, cwd: place.project, prompt: 'go' });
  const outcome = runCase(place, operation, () =>
    runProgram(place, [operation], { env: { CLAUDE_PROJECT_DIR: place.project }, input }));

  assert.deepEqual(outcome, {
    status: 0,
    reached: ['session-ignore', 'session-logs-claude'],
    reachedByFiles: ['session-ignore', 'session-logs-claude'],
    judgments: [],
  });
});

test('claude/orchestra/mode leaves the global and the session setting', (t) => {
  const operation = 'claude/orchestra/mode';
  const { configDirectory, pluginDataDir, env } = makeStateDirs(t, {
    plugin: 'orchestra',
    origin: ORIGIN,
  });
  const place = makePlace(t, { config: configDirectory, env });
  const outcome = runCase(place, operation, () => {
    const global = runProgram(place, [operation, pluginDataDir, SESSION_ID, 'off', '--global']);

    return global.status === 0
      ? runProgram(place, [operation, pluginDataDir, SESSION_ID, 'on'])
      : global;
  });

  assert.deepEqual(outcome, {
    status: 0,
    reached: ['claude-settings', 'claude-session-settings'],
    reachedByFiles: ['claude-settings', 'claude-session-settings'],
    judgments: [],
  });
});

test('claude/memento/decisions/record leaves a decision row and the ignore file', (t) => {
  const operation = 'claude/memento/decisions/record';
  const { configDirectory, stateDirectory, env } = makeStateDirs(t, {
    plugin: 'memento',
    origin: ORIGIN,
  });
  const place = makePlace(t, { config: configDirectory, env });
  const recordDirectory = getRecordDirectory(place.env);
  const prompt = { time: new Date().toISOString(), prompt: 'Keep the config in JSON' };
  const sessionPath = getSessionPath(place.project, SESSION_ID, prompt.time);

  mkdirSync(dirname(sessionPath), { recursive: true });
  writeFileSync(sessionPath, `${ JSON.stringify(prompt) }\n`);

  const outcome = runCase(place, operation, () => runProgram(place, [
    operation,
    recordDirectory ?? '',
    stateDirectory,
    SESSION_ID,
    place.project,
    'decide',
    '--question', 'Which format?',
    '--choice', 'JSON',
    '--quote', 'the config in JSON',
  ]));

  assert.deepEqual(outcome, {
    status: 0,
    reached: ['claude-decisions', 'claude-decisions-ignore'],
    reachedByFiles: ['claude-decisions', 'claude-decisions-ignore'],
    judgments: [],
  });
});

test('ordo/exclusion exclude leaves the project settings and the exclusion list', (t) => {
  const operation = 'ordo/exclusion';
  const config = makeTempDir(t);
  const place = makePlace(t, {
    config,
    env: { ...getGitEnv(process.env), CLAUDE_CONFIG_DIR: config },
    project: realpathSync(makeTempRepo(t)),
  });
  const outcome = runCase(place, operation, () =>
    runProgram(place, [operation, place.project, 'exclude']));

  assert.deepEqual(outcome, {
    status: 0,
    reached: ['claude-ordo', 'settings-local'],
    reachedByFiles: ['claude-ordo', 'settings-local'],
    judgments: [],
  });
});

test('ordo/machine leaves the standards in the home\'s configuration and its own folder', (t) => {
  assert.deepEqual(runOrdoMachine(t, undefined), {
    status: 0,
    reached: ['claude-ordo', 'claude-rules'],
    reachedByFiles: ['claude-ordo', 'claude-rules'],
    judgments: [],
  });
});

test('ordo/machine leaves the standards in the configuration of CLAUDE_CONFIG_DIR', (t) => {
  assert.deepEqual(runOrdoMachine(t, makeTempDir(t)), {
    status: 0,
    reached: ['claude-ordo', 'claude-rules'],
    reachedByFiles: ['claude-ordo', 'claude-rules'],
    judgments: [],
  });
});

// The install of ordo from the repository's plugin, with config as
// CLAUDE_CONFIG_DIR, or unset when undefined, and a global git config of its
// own outside the judged roots.
function runOrdoMachine(t: TestContext, config: string | undefined): Outcome {
  const operation = 'ordo/machine';
  const place = makePlace(t, {
    config,
    env: { ...getGitEnv(process.env), GIT_CONFIG_GLOBAL: join(makeTempDir(t), 'gitconfig') },
  });

  return runCase(place, operation, () =>
    runProgram(place, [operation, ORDO_PLUGIN, 'machine']));
}

// The case's place: a HOME, a TMPDIR and, unless given, a project of their
// own beside the given configuration and environment. With no configuration
// given, CLAUDE_CONFIG_DIR is unset and the configuration is .claude in HOME.
function makePlace(
  t: TestContext,
  given: {
    readonly config: string | undefined;
    readonly env: NodeJS.ProcessEnv;
    readonly project?: string;
  },
): Place {
  const home = makeTempDir(t);
  const project = given.project ?? makeTempDir(t);
  const config = given.config ?? join(home, '.claude');
  const env = Object.entries({ ...given.env, HOME: home, TMPDIR: makeTempDir(t) })
    .filter(([name]) => name !== 'CLAUDE_CONFIG_DIR');

  return {
    project,
    env: {
      ...Object.fromEntries(env),
      ...given.config === undefined ? {} : { CLAUDE_CONFIG_DIR: given.config },
    },
    roots: { home, [CLAUDE_CONFIG]: config, project },
  };
}

// Lists the declared roots before and after the writer runs: the collections
// reached are those of the entries it added, the judgments those of the
// whole tree it leaves.
function runCase(
  place: Place,
  operation: string,
  write: () => SpawnSyncReturns<string>,
): Outcome {
  const { roots } = place;
  const before = new Set(listTree(layout, roots));
  const { status, stderr } = write();
  const entries = listTree(layout, roots);
  const added = entries.filter((entry) => !before.has(entry));

  assert.equal(stderr, '');

  return {
    status,
    reached: findReached(layout, { roots, entries: added }),
    reachedByFiles: findReached(layout, {
      roots,
      entries: added.filter((entry) => lstatSync(entry).isFile()),
    }),
    judgments: judgeTree(layout, { roots, entries }, operation),
  };
}

// Runs hooks/run.sh with the args in the project, with the place's
// environment and any variables and stdin given.
function runProgram(
  place: Place,
  args: readonly string[],
  given: { readonly env?: NodeJS.ProcessEnv; readonly input?: string } = {},
): SpawnSyncReturns<string> {
  return spawnSync('bash', [RUN_SH, ...args], {
    cwd: place.project,
    encoding: 'utf8',
    env: { ...place.env, ...given.env },
    input: given.input ?? '',
    timeout: SUBPROCESS_TIMEOUT_MS,
  });
}
