import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { spawnWithInput } from '../../../../../hooks/shared/spawn/spawn-with-input.ts';
import { makeTempDir } from '../../../../helpers/make-temp-dir.ts';
import { makeStateDirs } from '../../../../helpers/state/make-state-dirs.ts';

const HOOKS = join(import.meta.dirname, '..', '..', '..', '..', '..', 'hooks');
const MAIN = join(HOOKS, 'claude/memento/remember/main.ts');
const RUN_SH = join(HOOKS, 'run.sh');
const SUBPROCESS_TIMEOUT_MS = 10000;
const PLUGIN = { plugin: 'memento', origin: 'inline' } as const;
const ISO_LINE = /^\{"time":"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z","prompt":"go"\}\n$/u;
const LOG_NAME = /^claude\/\d{4}-\d\d\/\d\dT\d\d-\d\d-\d\dZ_s1\.jsonl$/u;

test('exits 0 with no output and appends the typed prompt to the log', (t) => {
  const { env } = makeHook(t);
  const hookRun = runHook(env, makePrompt(String(env.TMPDIR)));

  assert.deepEqual([hookRun.status, hookRun.stdout, hookRun.stderr], [0, '', '']);
  assert.match(readFileSync(getLogPath(env), 'utf8'), ISO_LINE);
});

// A session in which cd ran: the payload's cwd moved, the session's root did not.
test('appends the prompt under CLAUDE_PROJECT_DIR when the payload cwd differs', (t) => {
  const { env } = makeHook(t);
  const movedDir = makeTempDir(t);
  const hookRun = runHook(env, makePrompt(movedDir));

  assert.deepEqual([hookRun.status, hookRun.stdout, hookRun.stderr], [0, '', '']);
  assert.match(readFileSync(getLogPath(env), 'utf8'), ISO_LINE);
  assert.equal(existsSync(join(movedDir, '.yapus')), false);
});

test('exits 0 with one line on stderr for stdin it cannot read', (t) => {
  const hookRun = runHook(makeHook(t).env, '{');

  assert.deepEqual(
    [hookRun.status, hookRun.stdout, hookRun.stderr],
    [0, '', 'yapus memento remember: stdin is not JSON; the prompt is not remembered\n'],
  );
});

test('exits 0 with one line on stderr and writes nothing without a project root', (t) => {
  const { env } = makeHook(t);

  delete env.CLAUDE_PROJECT_DIR;

  const hookRun = runHook(env, makePrompt(String(env.TMPDIR)));

  assert.deepEqual([hookRun.status, hookRun.stdout, getLineCount(hookRun.stderr)], [0, '', 1]);
  assert.equal(existsSync(join(String(env.TMPDIR), '.yapus')), false);
});

// The hook runs in the project root here, so a relative root would resolve.
test('exits 0 with one line on stderr and writes nothing for a relative root', (t) => {
  const env: NodeJS.ProcessEnv = { ...makeHook(t).env, CLAUDE_PROJECT_DIR: '.' };
  const hookRun = runHook(env, makePrompt(String(env.TMPDIR)));

  assert.deepEqual([hookRun.status, hookRun.stdout, getLineCount(hookRun.stderr)], [0, '', 1]);
  assert.equal(existsSync(join(String(env.TMPDIR), '.yapus')), false);
});

test('exits 0 with one line on stderr when the plugin data directory is unset', (t) => {
  const { env } = makeHook(t);

  delete env.CLAUDE_PLUGIN_DATA;

  const hookRun = runHook(env, makePrompt(String(env.TMPDIR)));

  assert.deepEqual([hookRun.status, hookRun.stdout, getLineCount(hookRun.stderr)], [0, '', 1]);
});

// A mode file that exists but cannot be read throws inside the program.
test('exits 0 with one line on stderr when the program crashes', (t) => {
  const { env, dataDir } = makeHook(t);

  mkdirSync(join(dataDir, 'sessions', 's1', 'orchestra', 'mode'), { recursive: true });

  const hookRun = runHook(env, makePrompt(String(env.TMPDIR)));

  assert.deepEqual([hookRun.status, hookRun.stdout, getLineCount(hookRun.stderr)], [0, '', 1]);
});

test('exits 0 through the bash entry point and appends the prompt', (t) => {
  const { env } = makeHook(t);
  const entryRun = spawnWithInput('bash', [RUN_SH, 'claude/memento/remember'], {
    encoding: 'utf8',
    env,
    input: makePrompt(String(env.TMPDIR)),
    timeout: SUBPROCESS_TIMEOUT_MS,
  });

  assert.deepEqual([entryRun.status, entryRun.stderr], [0, '']);
  assert.match(readFileSync(getLogPath(env), 'utf8'), ISO_LINE);
});

test('exits 0 with one line on stderr for a data dir that names no plugin', (t) => {
  const hookEnv = makeHook(t).env;
  const env = { ...hookEnv, CLAUDE_PLUGIN_DATA: makeTempDir(t) };
  const hookRun = runHook(env, makePrompt(String(hookEnv.CLAUDE_PROJECT_DIR)));

  assert.deepEqual([hookRun.status, hookRun.stdout], [0, '']);
  assert.match(
    hookRun.stderr,
    /^yapus memento remember: the plugin data directory [^\n]* is not named /u,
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

function makePrompt(cwd: string): string {
  return JSON.stringify({ session_id: 's1', cwd, prompt: 'go' });
}

// The lines of text that ends in a newline.
function getLineCount(text: string): number {
  return text.split('\n').length - 1;
}

// The one file of session s1 under the sessions directory, in a month
// directory and with the stamp of the moment the hook ran.
function getLogPath(env: NodeJS.ProcessEnv): string {
  const sessionsDirectory = join(String(env.TMPDIR), '.yapus', 'sessions');
  const names = readdirSync(sessionsDirectory, { encoding: 'utf8', recursive: true })
    .filter((name) => LOG_NAME.test(name));

  assert.equal(names.length, 1);

  return join(sessionsDirectory, String(names[0]));
}

// The caller's environment with HOME, TMPDIR and the project root in the
// test's own directory, and a plugin data directory, with the state
// directory it resolves to, in another.
function makeHook(t: TestContext): { readonly env: NodeJS.ProcessEnv; readonly dataDir: string } {
  const tempDir = makeTempDir(t);
  const { env, stateDirectory } = makeStateDirs(t, PLUGIN);

  return {
    env: {
      ...env,
      TMPDIR: tempDir,
      CLAUDE_PROJECT_DIR: tempDir,
    },
    dataDir: stateDirectory,
  };
}
