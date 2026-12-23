import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { spawnWithInput } from '../../../../../hooks/shared/spawn/spawn-with-input.ts';
import { POLICY_PATH } from '../../../../../hooks/claude/orchestra/policy/get-context.ts';
import { makeTempDir } from '../../../../helpers/make-temp-dir.ts';
import { makeStateDirs } from '../../../../helpers/state/make-state-dirs.ts';

const HOOKS = join(import.meta.dirname, '..', '..', '..', '..', '..', 'hooks');
const MAIN = join(HOOKS, 'claude/orchestra/policy/main.ts');
const RUN_SH = join(HOOKS, 'run.sh');
const SUBPROCESS_TIMEOUT_MS = 10000;
const SESSION_START = JSON.stringify({ session_id: 's1', hook_event_name: 'SessionStart' });
const POLICY_OUTPUT = `${ JSON.stringify({
  hookSpecificOutput: {
    hookEventName: 'SessionStart',
    additionalContext: readFileSync(POLICY_PATH, 'utf8'),
  },
}) }\n`;

test('exits 0 and writes the policy as SessionStart context', (t) => {
  const hookRun = spawnSync(process.execPath, [MAIN], {
    encoding: 'utf8',
    env: makeHookEnv(t),
    timeout: SUBPROCESS_TIMEOUT_MS,
  });

  assert.deepEqual([hookRun.status, hookRun.stderr], [0, '']);
  assert.deepEqual(JSON.parse(hookRun.stdout), {
    hookSpecificOutput: {
      hookEventName: 'SessionStart',
      additionalContext: readFileSync(POLICY_PATH, 'utf8'),
    },
  });
});

test('exits 0 through the bash entry point', (t) => {
  const entryRun = spawnSync('bash', [RUN_SH, 'claude/orchestra/policy'], {
    encoding: 'utf8',
    env: makeHookEnv(t),
    timeout: SUBPROCESS_TIMEOUT_MS,
  });

  assert.deepEqual([entryRun.status, entryRun.stderr], [0, '']);
});

test('writes nothing and exits 0 when the session file holds off', (t) => {
  const dataEnv = makeDataDir(t, { session: 'off' });
  const hookRun = runHook(makeHookEnv(t, dataEnv), SESSION_START);

  assert.deepEqual([hookRun.status, hookRun.stdout, hookRun.stderr], [0, '', '']);
});

test('writes nothing and exits 0 when the global file holds off', (t) => {
  const dataEnv = makeDataDir(t, { global: 'off' });
  const hookRun = runHook(makeHookEnv(t, dataEnv), SESSION_START);

  assert.deepEqual([hookRun.status, hookRun.stdout, hookRun.stderr], [0, '', '']);
});

test('writes the policy when the session file holds on over a global off', (t) => {
  const dataEnv = makeDataDir(t, { session: 'on', global: 'off' });
  const hookRun = runHook(makeHookEnv(t, dataEnv), SESSION_START);

  assert.deepEqual([hookRun.status, hookRun.stdout], [0, POLICY_OUTPUT]);
});

test('writes the policy when no mode file exists', (t) => {
  const hookRun = runHook(makeHookEnv(t, makeDataDir(t, {})), SESSION_START);

  assert.deepEqual([hookRun.status, hookRun.stdout], [0, POLICY_OUTPUT]);
});

test('writes the policy when the mode file is invalid', (t) => {
  const dataEnv = makeDataDir(t, { global: 'maybe' });
  const hookRun = runHook(makeHookEnv(t, dataEnv), SESSION_START);

  assert.deepEqual([hookRun.status, hookRun.stdout], [0, POLICY_OUTPUT]);
});

test('writes the policy when the session id is unsafe', (t) => {
  const dataEnv = makeDataDir(t, { global: 'off' });
  const hookRun = runHook(makeHookEnv(t, dataEnv), JSON.stringify({ session_id: '../s1' }));

  assert.deepEqual([hookRun.status, hookRun.stdout], [0, POLICY_OUTPUT]);
});

test('writes the policy when stdin is not JSON', (t) => {
  const dataEnv = makeDataDir(t, { global: 'off' });
  const hookRun = runHook(makeHookEnv(t, dataEnv), 'not json');

  assert.deepEqual([hookRun.status, hookRun.stdout], [0, POLICY_OUTPUT]);
});

test('writes the policy when the plugin data directory is not set', (t) => {
  const hookRun = runHook(makeHookEnv(t), SESSION_START);

  assert.deepEqual([hookRun.status, hookRun.stdout], [0, POLICY_OUTPUT]);
});

test('exits 2 with one line on stderr for a data dir that names no plugin', (t) => {
  const env = { ...makeHookEnv(t, makeDataDir(t, {})), CLAUDE_PLUGIN_DATA: makeTempDir(t) };
  const hookRun = runHook(env, SESSION_START);

  assert.deepEqual([hookRun.status, hookRun.stdout], [2, '']);
  assert.match(
    hookRun.stderr,
    /^yapus orchestra policy: the plugin data directory [^\n]* is not named /u,
  );
});

test('writes the policy when the plugin data directory is empty', (t) => {
  const env: NodeJS.ProcessEnv = { ...makeHookEnv(t), CLAUDE_PLUGIN_DATA: '' };

  writeFileSync(join(String(env.TMPDIR), 'mode'), 'off');

  assert.deepEqual([runHook(env, SESSION_START).stdout], [POLICY_OUTPUT]);
});

function runHook(env: NodeJS.ProcessEnv, stdinText: string) {
  return spawnWithInput(process.execPath, [MAIN], {
    cwd: env.TMPDIR,
    encoding: 'utf8',
    env,
    input: stdinText,
    timeout: SUBPROCESS_TIMEOUT_MS,
  });
}

// A plugin data directory whose state directory holds the mode files given:
// the global one and the one of session s1; the environment that names it.
function makeDataDir(
  t: TestContext,
  modes: { readonly global?: string; readonly session?: string },
): NodeJS.ProcessEnv {
  const { stateDirectory: dataDir, env } = makeStateDirs(t, {
    plugin: 'orchestra',
    origin: 'inline',
  });

  mkdirSync(join(dataDir, 'sessions'), { recursive: true });

  if (modes.global !== undefined) {
    mkdirSync(join(dataDir, 'global', 'orchestra'), { recursive: true });
    writeFileSync(join(dataDir, 'global', 'orchestra', 'mode'), modes.global);
  }

  if (modes.session !== undefined) {
    mkdirSync(join(dataDir, 'sessions', 's1', 'orchestra'), { recursive: true });
    writeFileSync(join(dataDir, 'sessions', 's1', 'orchestra', 'mode'), modes.session);
  }

  return env;
}

// The caller's environment with HOME and TMPDIR in the test's own directory
// and the plugin data and configuration directories of dataEnv, or without
// a plugin data directory.
function makeHookEnv(t: TestContext, dataEnv?: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const tempDir = makeTempDir(t);
  const env: NodeJS.ProcessEnv = { ...process.env, HOME: tempDir, TMPDIR: tempDir };

  if (dataEnv === undefined) {
    delete env.CLAUDE_PLUGIN_DATA;

    return env;
  }

  return {
    ...env,
    HOME: dataEnv.HOME,
    CLAUDE_CONFIG_DIR: dataEnv.CLAUDE_CONFIG_DIR,
    CLAUDE_PLUGIN_DATA: dataEnv.CLAUDE_PLUGIN_DATA,
  };
}
