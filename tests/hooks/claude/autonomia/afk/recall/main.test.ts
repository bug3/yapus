import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { spawnWithInput } from '../../../../../../hooks/shared/spawn/spawn-with-input.ts';
import {
  getRunStatePath,
} from '../../../../../../hooks/claude/shared/afk/state/get-run-state-path.ts';
import {
  writeRunState,
} from '../../../../../../hooks/claude/autonomia/afk/state/write-run-state.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';
import { makeStateDirs } from '../../../../../helpers/state/make-state-dirs.ts';
import { getRunState } from '../../../shared/afk/helpers/make-afk-run.ts';

const HOOKS = join(import.meta.dirname, '..', '..', '..', '..', '..', '..', 'hooks');
const MAIN = join(HOOKS, 'claude/autonomia/afk/recall/main.ts');
const RUN_SH = join(HOOKS, 'run.sh');
const SUBPROCESS_TIMEOUT_MS = 10000;
const SESSION_ID = 's1';
const COMPACT = JSON.stringify({ session_id: SESSION_ID, source: 'compact' });
const STATE = getRunState('/work/app', SESSION_ID, '2026-11-30T11:23:04.539Z');

test('exits 0 and writes the pointer as SessionStart context at compact in a run', (t) => {
  const { env, dataDir } = makeHook(t);

  writeRunState(dataDir, SESSION_ID, STATE);

  const hookRun = runHook(env, COMPACT);
  const pointer = 'An /afk run is active in this session. Read its run text again before your'
    + ' next step: `.yapus/afk/claude/2026-11/s1/30T11-23-04Z/run.md`. Its files are in'
    + ' `.yapus/afk/claude/2026-11/s1/30T11-23-04Z` under the project root.';

  assert.deepEqual([hookRun.status, hookRun.stderr], [0, '']);
  assert.deepEqual(JSON.parse(hookRun.stdout), {
    hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: pointer },
  });
});

test('writes the pointer of the run the marker names under another configuration', (t) => {
  const { env, dataDir } = makeHook(t);

  writeRunState(dataDir, SESSION_ID, STATE);
  writeFileSync(join(String(env.CLAUDE_PLUGIN_DATA), 'afk-active'), `${ dataDir }\n`);

  const hookRun = runHook({ ...env, CLAUDE_CONFIG_DIR: join(makeTempDir(t), '.claude') }, COMPACT);

  assert.deepEqual([hookRun.status, hookRun.stderr], [0, '']);
  assert.match(hookRun.stdout, /An \/afk run is active in this session/u);
});

test('exits 0 with no output at compact outside a run', (t) => {
  const hookRun = runHook(makeHook(t).env, COMPACT);

  assert.deepEqual([hookRun.status, hookRun.stdout, hookRun.stderr], [0, '', '']);
});

test('exits 2 with one line on stderr for stdin it cannot read', (t) => {
  const hookRun = runHook(makeHook(t).env, '{');

  assert.deepEqual(
    [hookRun.status, hookRun.stdout, hookRun.stderr],
    [2, '', 'yapus autonomia afk recall: stdin is not JSON; the afk run is not given back\n'],
  );
});

// A state path that is a directory throws inside the program.
test('exits 2 with one line on stderr when the program crashes', (t) => {
  const { env, dataDir } = makeHook(t);

  mkdirSync(getRunStatePath(dataDir, SESSION_ID), { recursive: true });

  const hookRun = runHook(env, COMPACT);

  assert.deepEqual([hookRun.status, hookRun.stdout], [2, '']);
  assert.match(hookRun.stderr, /^yapus autonomia afk recall: crashed: .*; tell the person\n$/u);
});

test('exits 2 with one line on stderr for a data dir that names no plugin', (t) => {
  const { env } = makeHook(t);
  const hookRun = runHook({ ...env, CLAUDE_PLUGIN_DATA: makeTempDir(t) }, COMPACT);

  assert.deepEqual([hookRun.status, hookRun.stdout], [2, '']);
  assert.match(
    hookRun.stderr,
    /^yapus autonomia afk recall: the plugin data directory [^\n]* is not named /u,
  );
});

test('exits 0 through the bash entry point', (t) => {
  const entryRun = spawnWithInput('bash', [RUN_SH, 'claude/autonomia/afk/recall'], {
    encoding: 'utf8',
    env: makeHook(t).env,
    input: COMPACT,
    timeout: SUBPROCESS_TIMEOUT_MS,
  });

  assert.deepEqual([entryRun.status, entryRun.stderr], [0, '']);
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

// The caller's environment with HOME and TMPDIR in the test's own directory
// and a plugin data directory and configuration directory in another, and
// the state directory they resolve to.
function makeHook(t: TestContext): { readonly env: NodeJS.ProcessEnv; readonly dataDir: string } {
  const tempDir = makeTempDir(t);
  const { env, stateDirectory } = makeStateDirs(t, { plugin: 'autonomia', origin: 'inline' });

  return { env: { ...env, TMPDIR: tempDir }, dataDir: stateDirectory };
}
