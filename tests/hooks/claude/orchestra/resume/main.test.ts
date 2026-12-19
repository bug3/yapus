import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { makeTempDir } from '../../../../helpers/make-temp-dir.ts';
import { makeStateDirs } from '../../../../helpers/state/make-state-dirs.ts';

const NO_STATE = 'no state directory: CLAUDE_PLUGIN_DATA is not set, or neither '
  + 'CLAUDE_CONFIG_DIR nor HOME is';
const FIX = 'set CLAUDE_CONFIG_DIR or HOME, or reinstall the plugin';

const HOOKS = join(import.meta.dirname, '..', '..', '..', '..', '..', 'hooks');
const MAIN = join(HOOKS, 'claude/orchestra/resume/main.ts');
const RUN_SH = join(HOOKS, 'run.sh');
const SUBPROCESS_TIMEOUT_MS = 10000;
const PLUGIN = { plugin: 'orchestra', origin: 'inline' } as const;
const SEND = {
  session_id: 's1',
  tool_name: 'SendMessage',
  tool_input: { to: 'a1', summary: 'Follow-up', message: 'Reply with the single word OK.' },
  tool_response: { success: true, message: 'Resuming agent a1', resumedAgentId: 'a1' },
  tool_use_id: 'toolu_1',
};
const RESUMED = JSON.stringify(SEND);
const QUEUED = JSON.stringify({
  ...SEND,
  tool_response: { success: true, message: 'Message queued for delivery to a1.' },
});

test('exits 0 with no output and writes the row for a resume', (t) => {
  const { env, dataDir } = makeHook(t);
  const hookRun = runHook(env, RESUMED);

  assert.deepEqual([hookRun.status, hookRun.stdout, hookRun.stderr], [0, '', '']);
  assert.equal(existsSync(join(dataDir, 'global', 'orchestra', 'agents.jsonl')), true);
});

test('exits 0 with no output and no row for a queued message', (t) => {
  const { env, dataDir } = makeHook(t);
  const hookRun = runHook(env, QUEUED);

  assert.deepEqual([hookRun.status, hookRun.stdout, hookRun.stderr], [0, '', '']);
  assert.equal(existsSync(join(dataDir, 'global', 'orchestra', 'agents.jsonl')), false);
});

test('exits 2 and names the reason for stdin it cannot read', (t) => {
  const { env, dataDir } = makeHook(t);
  const hookRun = runHook(env, '{');

  assert.deepEqual(
    [hookRun.status, hookRun.stderr],
    [2, 'yapus orchestra resume: stdin is not JSON; the resume is not recorded\n'],
  );
  assert.equal(existsSync(join(dataDir, 'global', 'orchestra', 'agents.jsonl')), false);
});

test('exits 2 with one line on stderr when CLAUDE_PLUGIN_DATA is empty', (t) => {
  const env = { ...makeHook(t).env, CLAUDE_PLUGIN_DATA: '' };
  const hookRun = runHook(env, RESUMED);

  assert.deepEqual(
    [hookRun.status, hookRun.stderr],
    [2, `yapus orchestra resume: ${ NO_STATE }; ${ FIX }\n`],
  );
});

test('exits 0 through the bash entry point for a resume', (t) => {
  const entryRun = spawnSync('bash', [RUN_SH, 'claude/orchestra/resume'], {
    encoding: 'utf8',
    env: makeHook(t).env,
    input: RESUMED,
    timeout: SUBPROCESS_TIMEOUT_MS,
  });

  assert.deepEqual([entryRun.status, entryRun.stderr], [0, '']);
});

test('exits 2 with one line on stderr for a data dir that names no plugin', (t) => {
  const hookEnv = makeHook(t).env;
  const env = { ...hookEnv, CLAUDE_PLUGIN_DATA: makeTempDir(t) };
  const hookRun = runHook(env, RESUMED);

  assert.deepEqual([hookRun.status, hookRun.stdout], [2, '']);
  assert.match(
    hookRun.stderr,
    /^yapus orchestra resume: the plugin data directory [^\n]* is not named /u,
  );
});

// In the test's own directory, so a hook that takes an empty data directory
// for the working directory writes nothing into the repository.
function runHook(env: NodeJS.ProcessEnv, stdinText: string) {
  return spawnSync(process.execPath, [MAIN], {
    cwd: env.TMPDIR,
    encoding: 'utf8',
    env,
    input: stdinText,
    timeout: SUBPROCESS_TIMEOUT_MS,
  });
}

// The caller's environment with HOME and TMPDIR in the test's own
// directory, and a plugin data directory, with the state directory it
// resolves to, in another.
function makeHook(t: TestContext): { readonly env: NodeJS.ProcessEnv; readonly dataDir: string } {
  const tempDir = makeTempDir(t);
  const { env, stateDirectory } = makeStateDirs(t, PLUGIN);

  return {
    env: { ...env, TMPDIR: tempDir },
    dataDir: stateDirectory,
  };
}
