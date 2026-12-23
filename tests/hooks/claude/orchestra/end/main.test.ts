import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { spawnWithInput } from '../../../../../hooks/shared/spawn/spawn-with-input.ts';
import { makeTempDir } from '../../../../helpers/make-temp-dir.ts';
import { makeStateDirs } from '../../../../helpers/state/make-state-dirs.ts';

const HOOKS = join(import.meta.dirname, '..', '..', '..', '..', '..', 'hooks');
const MAIN = join(HOOKS, 'claude/orchestra/end/main.ts');
const RUN_SH = join(HOOKS, 'run.sh');
const SUBPROCESS_TIMEOUT_MS = 10000;
const PLUGIN = { plugin: 'orchestra', origin: 'inline' } as const;
const END = JSON.stringify({
  session_id: 's1',
  tool_name: 'Agent',
  tool_input: { subagent_type: 'orchestra:runner', description: '[standard] run it' },
  tool_response: { status: 'completed', agentId: 'a1' },
});

test('exits 0 with no output and writes the row for an ended launch', (t) => {
  const { env, dataDir } = makeHook(t);
  const hookRun = runHook(env, END);

  assert.deepEqual([hookRun.status, hookRun.stdout, hookRun.stderr], [0, '', '']);
  assert.equal(existsSync(join(dataDir, 'global', 'orchestra', 'agents.jsonl')), true);
});

test('exits 2 and names the reason for stdin it cannot read', (t) => {
  const hookRun = runHook(makeHook(t).env, '{');

  assert.deepEqual(
    [hookRun.status, hookRun.stderr],
    [2, 'yapus orchestra end: stdin is not JSON; the end is not recorded\n'],
  );
});

test('exits 0 through the bash entry point for an ended launch', (t) => {
  const entryRun = spawnWithInput('bash', [RUN_SH, 'claude/orchestra/end'], {
    encoding: 'utf8',
    env: makeHook(t).env,
    input: END,
    timeout: SUBPROCESS_TIMEOUT_MS,
  });

  assert.deepEqual([entryRun.status, entryRun.stderr], [0, '']);
});

test('exits 2 with one line on stderr for a data dir that names no plugin', (t) => {
  const hookEnv = makeHook(t).env;
  const env = { ...hookEnv, CLAUDE_PLUGIN_DATA: makeTempDir(t) };
  const hookRun = runHook(env, END);

  assert.deepEqual([hookRun.status, hookRun.stdout], [2, '']);
  assert.match(
    hookRun.stderr,
    /^yapus orchestra end: the plugin data directory [^\n]* is not named /u,
  );
});

// In the test's own directory, so a hook that takes an empty data directory
// for the working directory writes nothing into the repository.
function runHook(env: NodeJS.ProcessEnv, stdinText: string) {
  return spawnWithInput(process.execPath, [MAIN], {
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
