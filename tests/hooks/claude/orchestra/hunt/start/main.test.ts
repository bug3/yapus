import assert from 'node:assert/strict';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { spawnWithInput } from '../../../../../../hooks/shared/spawn/spawn-with-input.ts';
import { isRecord } from '../../../../../../hooks/shared/is-record.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';
import { makeStateDirs } from '../../../../../helpers/state/make-state-dirs.ts';

const NO_STATE = 'no state directory: CLAUDE_PLUGIN_DATA or HOME is not set';

const HOOKS = join(import.meta.dirname, '..', '..', '..', '..', '..', '..', 'hooks');
const MAIN = join(HOOKS, 'claude/orchestra/hunt/start/main.ts');
const RUN_SH = join(HOOKS, 'run.sh');
const TEMPLATE = readFileSync(join(HOOKS, 'claude/orchestra/hunt/hunt.md'), 'utf8');
const SUBPROCESS_TIMEOUT_MS = 10000;
const SESSION_ID = 's1';
const STARTUP = JSON.stringify({ session_id: SESSION_ID, source: 'startup' });
const NOT_GIVEN = 'the bug hunt\'s session text is not given; the person fixes that and runs '
  + '/orchestra:bug-hunt on';

interface HookEnv {
  readonly env: NodeJS.ProcessEnv;
  readonly dataDir: string;
  readonly projectRoot: string;
}

test('gives the session text with the count command of its stdin and environment', (t) => {
  const hookEnv = makeHookEnv(t);

  writeSessionFile(hookEnv.dataDir, 'bug-hunt', 'on');

  const hookRun = runHook(hookEnv.env, STARTUP);
  const command = `\`bash ${ RUN_SH } claude/orchestra/hunt/count ${ hookEnv.dataDir } ${
    SESSION_ID } ${ hookEnv.projectRoot }\``;

  assert.deepEqual([hookRun.status, hookRun.stderr], [0, '']);
  assert.equal(
    getAdditionalContext(hookRun.stdout),
    TEMPLATE.replace('{command}', command).trimEnd(),
  );
});

test('exits 0 with no output with no switch file', (t) => {
  const hookRun = runHook(makeHookEnv(t).env, STARTUP);

  assert.deepEqual([hookRun.status, hookRun.stdout, hookRun.stderr], [0, '', '']);
});

test('exits 0 with no output in a session switched off while the bug hunt is on', (t) => {
  const hookEnv = makeHookEnv(t);

  writeSessionFile(hookEnv.dataDir, 'bug-hunt', 'on');
  writeSessionFile(hookEnv.dataDir, 'mode', 'off');

  const hookRun = runHook(hookEnv.env, STARTUP);

  assert.deepEqual([hookRun.status, hookRun.stdout, hookRun.stderr], [0, '', '']);
});

test('writes nothing in the directories it names', (t) => {
  const hookEnv = makeHookEnv(t);

  writeSessionFile(hookEnv.dataDir, 'bug-hunt', 'on');
  runHook(hookEnv.env, STARTUP);

  assert.deepEqual(
    [readdirSync(hookEnv.dataDir), readdirSync(hookEnv.projectRoot)],
    [['sessions'], []],
  );
});

test('exits 2 with one line on stderr for stdin it cannot read', (t) => {
  const hookRun = runHook(makeHookEnv(t).env, '{');

  assert.deepEqual([hookRun.status, hookRun.stdout, hookRun.stderr], [
    2,
    '',
    `yapus orchestra hunt start: stdin is not JSON; ${ NOT_GIVEN }\n`,
  ]);
});

test('exits 2 with one line on stderr with CLAUDE_PLUGIN_DATA empty', (t) => {
  const hookRun = runHook({ ...makeHookEnv(t).env, CLAUDE_PLUGIN_DATA: '' }, STARTUP);

  assert.deepEqual([hookRun.status, hookRun.stdout, hookRun.stderr], [
    2,
    '',
    `yapus orchestra hunt start: ${ NO_STATE }; ${ NOT_GIVEN }\n`,
  ]);
});

test('exits 2 with one line on stderr for a data dir that names no plugin', (t) => {
  const hookRun = runHook({ ...makeHookEnv(t).env, CLAUDE_PLUGIN_DATA: makeTempDir(t) }, STARTUP);

  assert.deepEqual([hookRun.status, hookRun.stdout], [2, '']);
  assert.match(
    hookRun.stderr,
    /^yapus orchestra hunt start: the plugin data directory [^\n]* is not named /u,
  );
});

test('exits 2 with one line on stderr for a relative CLAUDE_PROJECT_DIR with the hunt on', (t) => {
  const hookEnv = makeHookEnv(t);

  writeSessionFile(hookEnv.dataDir, 'bug-hunt', 'on');

  const hookRun = runHook({ ...hookEnv.env, CLAUDE_PROJECT_DIR: 'app' }, STARTUP);

  assert.deepEqual([hookRun.status, hookRun.stdout, hookRun.stderr], [
    2,
    '',
    `yapus orchestra hunt start: CLAUDE_PROJECT_DIR is not an absolute path; ${ NOT_GIVEN }\n`,
  ]);
});

test('exits 2 with one line on stderr that names a switch file it cannot read', (t) => {
  const hookEnv = makeHookEnv(t);
  const path = join(hookEnv.dataDir, 'sessions', SESSION_ID, 'orchestra', 'bug-hunt');

  mkdirSync(path, { recursive: true });

  const hookRun = runHook(hookEnv.env, STARTUP);

  assert.deepEqual([hookRun.status, hookRun.stdout], [2, '']);
  assert.match(hookRun.stderr, /^yapus orchestra hunt start: cannot read [^\n]*\n$/u);
  assert.ok(hookRun.stderr.includes(` ${ path }: EISDIR`), hookRun.stderr);
});

test('exits 0 through the bash entry point', (t) => {
  const hookEnv = makeHookEnv(t);

  writeSessionFile(hookEnv.dataDir, 'bug-hunt', 'on');

  const entryRun = spawnWithInput('bash', [RUN_SH, 'claude/orchestra/hunt/start'], {
    encoding: 'utf8',
    env: hookEnv.env,
    input: STARTUP,
    timeout: SUBPROCESS_TIMEOUT_MS,
  });

  assert.deepEqual([entryRun.status, entryRun.stderr], [0, '']);
  assert.ok(getAdditionalContext(entryRun.stdout).includes(' claude/orchestra/hunt/count '));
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

// The caller's environment with HOME and TMPDIR in the test's own directory,
// the plugin data and configuration directories, with the state directory
// they resolve to, and the project in others.
function makeHookEnv(t: TestContext): HookEnv {
  const home = makeTempDir(t);
  const { stateDirectory, env } = makeStateDirs(t, { plugin: 'orchestra', origin: 'inline' });
  const projectRoot = makeTempDir(t);

  return {
    env: { ...env, TMPDIR: home, CLAUDE_PROJECT_DIR: projectRoot },
    dataDir: stateDirectory,
    projectRoot,
  };
}

// The session's own setting file, which wins over the global one.
function writeSessionFile(dataDir: string, name: string, text: string): void {
  const directory = join(dataDir, 'sessions', SESSION_ID, 'orchestra');

  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, name), `${ text }\n`);
}

function getAdditionalContext(stdout: string): string {
  const output: unknown = JSON.parse(stdout);

  assert.ok(isRecord(output) && isRecord(output.hookSpecificOutput));

  return String(output.hookSpecificOutput.additionalContext);
}
