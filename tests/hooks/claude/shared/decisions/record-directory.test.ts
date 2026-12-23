import assert from 'node:assert/strict';
import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { chmodSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { spawnWithInput } from '../../../../../hooks/shared/spawn/spawn-with-input.ts';
import {
  readRunState,
} from '../../../../../hooks/claude/shared/afk/state/read-run-state.ts';
import {
  readDecisionRows,
} from '../../../../../hooks/shared/decisions/read-decision-rows.ts';
import { isRecord } from '../../../../../hooks/shared/is-record.ts';
import { makeTempDir } from '../../../../helpers/make-temp-dir.ts';
import { makeTempRepo } from '../../../../helpers/make-temp-repo.ts';
import { runGit } from '../../../../helpers/run-git.ts';
import { makeStateDirs } from '../../../../helpers/state/make-state-dirs.ts';
import {
  makeBoxInput,
  RECOMMENDED,
  SESSION_ID,
} from '../../memento/decisions/capture/make-box-input.ts';
import { machinePaths } from '../../../../helpers/store/machine-paths.ts';

const HOOKS = join(import.meta.dirname, '..', '..', '..', '..', '..', 'hooks');
const RUN_SH = join(HOOKS, 'run.sh');
const SUBPROCESS_TIMEOUT_MS = 30000;
const EXECUTABLE = 0o755;
const AUTH_STATUS = JSON.stringify({ authMethod: 'claude.ai', apiProvider: 'firstParty' });
// The record directory's place among the words of the person's command:
// bash, the runner, the program, then the record directory.
const RECORD_DIRECTORY_WORD = 3;
// Prints each word of the command line after it on a line of its own.
const PRINT_WORDS = 'printf \'%s\\n\' ';
// The first code span of the start text that starts the person's command.
const COMMAND_SPAN = /`(bash [^`]+)`/u;

interface HookEnv {
  readonly env: NodeJS.ProcessEnv;
  readonly pluginDataDir: string;
  // The state directory the plugin data directory resolves to.
  readonly dataDir: string;
}

// The three hooks that resolve the record directory run in one hook
// environment, each through the runner as hooks.json registers it: the
// decisions start names it in the person's command, the afk prompt hook
// hands it to the run state through the prompt file, and the capture writes
// the box's two rows to it.
test('names one record directory with no CLAUDE_CONFIG_DIR in all three hooks', (t) => {
  const home = makeTempDir(t);
  const hookEnv = makeHookEnv(t, { CLAUDE_CONFIG_DIR: '', HOME: home }, join(home, '.claude'));
  const recordDirectory = join(home, '.yapus', 'user-data', 'decisions');

  assert.deepEqual(readNamedDirectories(hookEnv), [recordDirectory, recordDirectory]);
  assert.equal(readDecisionRows(recordDirectory).rows.length, 2);
});

test('names one record directory with CLAUDE_CONFIG_DIR set in all three hooks', (t) => {
  const configDirectory = makeTempDir(t);
  const home = makeTempDir(t);
  const hookEnv = makeHookEnv(
    t,
    { CLAUDE_CONFIG_DIR: configDirectory, HOME: home },
    configDirectory,
  );
  const recordDirectory = join(home, '.yapus', 'user-data', 'decisions');

  assert.deepEqual(readNamedDirectories(hookEnv), [recordDirectory, recordDirectory]);
  assert.equal(readDecisionRows(recordDirectory).rows.length, 2);
});

// The start text's record directory and the run state's, after the capture
// has written the box.
function readNamedDirectories(hookEnv: HookEnv): readonly (string | undefined)[] {
  const fromStart = readStartDirectory(hookEnv);
  const fromRun = readRunDirectory(hookEnv);
  const captureRun = runHook(
    hookEnv,
    ['claude/memento/decisions/capture'],
    makeBoxInput(RECOMMENDED),
  );

  assert.deepEqual([captureRun.status, captureRun.stderr], [0, '']);

  return [fromStart, fromRun];
}

function readStartDirectory(hookEnv: HookEnv): string {
  const startRun = runHook(
    hookEnv,
    ['claude/memento/decisions/start'],
    JSON.stringify({ session_id: SESSION_ID, source: 'startup' }),
  );
  const output: unknown = JSON.parse(startRun.stdout);

  assert.ok(isRecord(output) && isRecord(output.hookSpecificOutput));

  const context = String(output.hookSpecificOutput.additionalContext);
  const command = COMMAND_SPAN.exec(context)?.[1];

  assert.ok(command !== undefined);

  // Split by the shell, which reads the quotes the start text puts around a
  // directory that needs them.
  const wordsRun = spawnSync('bash', ['-c', `${ PRINT_WORDS }${ command }`], {
    encoding: 'utf8',
    timeout: SUBPROCESS_TIMEOUT_MS,
  });

  assert.equal(wordsRun.status, 0);

  return String(wordsRun.stdout.split('\n')[RECORD_DIRECTORY_WORD]);
}

function readRunDirectory(hookEnv: HookEnv): string | undefined {
  const promptRun = runHook(
    hookEnv,
    ['claude/autonomia/afk/prompt'],
    JSON.stringify({ session_id: SESSION_ID, prompt: '/afk' }),
  );
  const commandRun = runHook(
    hookEnv,
    ['claude/autonomia/afk/command', hookEnv.pluginDataDir, SESSION_ID],
    '',
  );

  assert.deepEqual([promptRun.status, commandRun.status, commandRun.stderr], [0, 0, '']);

  const read = readRunState(hookEnv.dataDir, SESSION_ID);

  assert.ok(read.kind === 'run');

  return read.state.recordDirectory;
}

// The caller's environment with the configuration variables given, a plugin
// data directory in the configuration directory they name, a committed
// project, and a PATH whose claude prints a subscription's auth status, so
// the machine's own claude is never asked.
function makeHookEnv(
  t: TestContext,
  config: Readonly<Record<string, string>>,
  configDirectory: string,
): HookEnv {
  const { pluginDataDir, env } = makeStateDirs(t, {
    plugin: 'memento',
    origin: 'inline',
    configDirectory,
  });
  const home = config.HOME ?? '';
  const projectRoot = makeTempRepo(t);
  const bin = makeTempDir(t);
  const claude = join(bin, 'claude');

  runGit(['commit', '--quiet', '--allow-empty', '--message', 'start'], projectRoot);
  writeFileSync(claude, `#!/bin/sh\nprintf '%s\\n' '${ AUTH_STATUS }'\n`);
  chmodSync(claude, EXECUTABLE);

  return {
    env: {
      ...env,
      ...config,
      PATH: `${ bin }:${ process.env.PATH ?? '' }`,
      CLAUDE_PROJECT_DIR: projectRoot,
    },
    pluginDataDir,
    dataDir: machinePaths({ home, configDirectory, origin: 'inline' }).claudeState,
  };
}

// The program and its arguments run by the runner with the stdin given.
function runHook(
  hookEnv: HookEnv,
  programArgs: readonly string[],
  input: string,
): SpawnSyncReturns<string> {
  return spawnWithInput('bash', [RUN_SH, ...programArgs], {
    encoding: 'utf8',
    env: hookEnv.env,
    input,
    timeout: SUBPROCESS_TIMEOUT_MS,
  });
}
