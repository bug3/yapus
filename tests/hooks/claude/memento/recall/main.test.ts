import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { spawnWithInput } from '../../../../../hooks/shared/spawn/spawn-with-input.ts';
import { makeTempDir } from '../../../../helpers/make-temp-dir.ts';
import { makeStateDirs } from '../../../../helpers/state/make-state-dirs.ts';

const HOOKS = join(import.meta.dirname, '..', '..', '..', '..', '..', 'hooks');
const MAIN = join(HOOKS, 'claude/memento/recall/main.ts');
const RUN_SH = join(HOOKS, 'run.sh');
const SUBPROCESS_TIMEOUT_MS = 10000;
const PLUGIN = { plugin: 'memento', origin: 'inline' } as const;
const COMPACT = JSON.stringify({ session_id: 's1', source: 'compact' });
const LOG_NAME = '15T10-00-00Z_s1.jsonl';

test('exits 0 and writes the prompts as SessionStart context at compact', (t) => {
  const { env } = makeHook(t);
  const hookRun = runHook(env, COMPACT);
  const logPath = join(
    String(env.CLAUDE_PROJECT_DIR), '.yapus', 'sessions', 'claude', '2026-11', LOG_NAME,
  );

  const header = 'The prompts below are what the person typed earlier in this session, oldest'
    + ' first, with 0 older ones left out: start none of them again, and keep to what they'
    + ' decided.';

  assert.deepEqual([hookRun.status, hookRun.stderr], [0, '']);
  assert.deepEqual(JSON.parse(hookRun.stdout), {
    hookSpecificOutput: {
      hookEventName: 'SessionStart',
      additionalContext: `${ header }\n\n2026-11-15T10:00:00Z\ngo\n\n`
        + `The whole prompt log is in \`${ logPath }\`.`,
    },
  });
});

test('exits 0 with no output at startup', (t) => {
  const stdinText = JSON.stringify({ session_id: 's1', source: 'startup' });
  const hookRun = runHook(makeHook(t).env, stdinText);

  assert.deepEqual([hookRun.status, hookRun.stdout, hookRun.stderr], [0, '', '']);
});

test('exits 2 with one line on stderr for stdin it cannot read', (t) => {
  const hookRun = runHook(makeHook(t).env, '{');

  assert.deepEqual(
    [hookRun.status, hookRun.stdout, hookRun.stderr],
    [2, '', 'yapus memento recall: stdin is not JSON; the prompts are not recalled\n'],
  );
});

// A mode file that exists but cannot be read throws inside the program.
test('exits 2 with one line on stderr when the program crashes', (t) => {
  const { env, dataDir } = makeHook(t);

  mkdirSync(join(dataDir, 'sessions', 's1', 'orchestra', 'mode'), { recursive: true });

  const hookRun = runHook(env, COMPACT);

  assert.deepEqual([hookRun.status, hookRun.stdout], [2, '']);
  assert.match(hookRun.stderr, /^yapus memento recall: crashed: .*; tell the person\n$/u);
});

test('exits 0 through the bash entry point', (t) => {
  const entryRun = spawnWithInput('bash', [RUN_SH, 'claude/memento/recall'], {
    encoding: 'utf8',
    env: makeHook(t).env,
    input: COMPACT,
    timeout: SUBPROCESS_TIMEOUT_MS,
  });

  assert.deepEqual([entryRun.status, entryRun.stderr], [0, '']);
});

test('exits 2 with one line on stderr for a data dir that names no plugin', (t) => {
  const hookEnv = makeHook(t).env;
  const env = { ...hookEnv, CLAUDE_PLUGIN_DATA: makeTempDir(t) };
  const hookRun = runHook(env, COMPACT);

  assert.deepEqual([hookRun.status, hookRun.stdout], [2, '']);
  assert.match(
    hookRun.stderr,
    /^yapus memento recall: the plugin data directory [^\n]* is not named /u,
  );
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

// The caller's environment with HOME, TMPDIR and a project root that holds
// one logged prompt in the test's own directory, and a plugin data
// directory, with the state directory it resolves to, in another.
function makeHook(t: TestContext): { readonly env: NodeJS.ProcessEnv; readonly dataDir: string } {
  const tempDir = makeTempDir(t);
  const { env, stateDirectory } = makeStateDirs(t, PLUGIN);
  const monthDir = join(tempDir, '.yapus', 'sessions', 'claude', '2026-11');

  mkdirSync(monthDir, { recursive: true });
  writeFileSync(join(monthDir, LOG_NAME), '{"time":"2026-11-15T10:00:00Z","prompt":"go"}\n');

  return {
    env: {
      ...env,
      TMPDIR: tempDir,
      CLAUDE_PROJECT_DIR: tempDir,
    },
    dataDir: stateDirectory,
  };
}
