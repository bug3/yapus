import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import {
  RUN_TEXT_PATH,
} from '../../../../../../hooks/claude/delegator/afk/recall/get-pointer.ts';
import {
  getRunStatePath,
} from '../../../../../../hooks/claude/delegator/afk/state/get-run-state-path.ts';
import {
  writeRunState,
} from '../../../../../../hooks/claude/delegator/afk/state/write-run-state.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';
import { getRunState } from '../helpers/make-afk-run.ts';

const HOOKS = join(import.meta.dirname, '..', '..', '..', '..', '..', '..', 'hooks');
const MAIN = join(HOOKS, 'claude', 'delegator', 'afk', 'recall', 'main.ts');
const RUN_SH = join(HOOKS, 'run.sh');
const SUBPROCESS_TIMEOUT_MS = 10000;
const SESSION_ID = 's1';
const COMPACT = JSON.stringify({ session_id: SESSION_ID, source: 'compact' });
const STATE = getRunState('/work/app', SESSION_ID, '2026-11-30T11:23:04.539Z');

test('exits 0 and writes the pointer as SessionStart context at compact in a run', (t) => {
  const env = makeHookEnv(t);

  writeRunState(String(env.CLAUDE_PLUGIN_DATA), SESSION_ID, STATE);

  const hookRun = runHook(env, COMPACT);
  const pointer = 'An /afk run is active in this session. Read its run text again before your'
    + ` next step: \`${ RUN_TEXT_PATH }\`. Its files are in`
    + ' `.yapus/afk/2026-11/30T11-23-04Z_s1` under the project root.';

  assert.deepEqual([hookRun.status, hookRun.stderr], [0, '']);
  assert.deepEqual(JSON.parse(hookRun.stdout), {
    hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: pointer },
  });
});

test('exits 0 with no output at compact outside a run', (t) => {
  const hookRun = runHook(makeHookEnv(t), COMPACT);

  assert.deepEqual([hookRun.status, hookRun.stdout, hookRun.stderr], [0, '', '']);
});

test('exits 2 with one line on stderr for stdin it cannot read', (t) => {
  const hookRun = runHook(makeHookEnv(t), '{');

  assert.deepEqual(
    [hookRun.status, hookRun.stdout, hookRun.stderr],
    [2, '', 'yapus delegator afk recall: stdin is not JSON; the afk run is not given back\n'],
  );
});

// A state path that is a directory throws inside the program.
test('exits 2 with one line on stderr when the program crashes', (t) => {
  const env = makeHookEnv(t);

  mkdirSync(getRunStatePath(String(env.CLAUDE_PLUGIN_DATA), SESSION_ID), { recursive: true });

  const hookRun = runHook(env, COMPACT);

  assert.deepEqual([hookRun.status, hookRun.stdout], [2, '']);
  assert.match(hookRun.stderr, /^yapus delegator afk recall: crashed: .*; fix the hook\n$/u);
});

test('exits 0 through the bash entry point', (t) => {
  const entryRun = spawnSync('bash', [RUN_SH, 'claude/delegator/afk/recall'], {
    encoding: 'utf8',
    env: makeHookEnv(t),
    input: COMPACT,
    timeout: SUBPROCESS_TIMEOUT_MS,
  });

  assert.deepEqual([entryRun.status, entryRun.stderr], [0, '']);
});

function runHook(env: NodeJS.ProcessEnv, stdinText: string) {
  return spawnSync(process.execPath, [MAIN], {
    cwd: env.TMPDIR,
    encoding: 'utf8',
    env,
    input: stdinText,
    timeout: SUBPROCESS_TIMEOUT_MS,
  });
}

// The caller's environment with HOME and TMPDIR in the test's own directory
// and the plugin data directory in another.
function makeHookEnv(t: TestContext): NodeJS.ProcessEnv {
  const tempDir = makeTempDir(t);

  return {
    ...process.env,
    HOME: tempDir,
    TMPDIR: tempDir,
    CLAUDE_PLUGIN_DATA: makeTempDir(t),
  };
}
