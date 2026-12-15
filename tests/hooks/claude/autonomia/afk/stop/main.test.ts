import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';
import { makeStateDirs } from '../../../../../helpers/state/make-state-dirs.ts';
import { writeFinish } from '../finish/write-finish.ts';
import { makeStopRun } from './make-stop-run.ts';

const HOOKS = join(import.meta.dirname, '..', '..', '..', '..', '..', '..', 'hooks');
const RUN_SH = join(HOOKS, 'run.sh');
const ENTRY = join(HOOKS, 'claude/autonomia/afk/stop/main.ts');
const SUBPROCESS_TIMEOUT_MS = 20000;
const PLUGIN = { plugin: 'autonomia', origin: 'inline' } as const;
// Well below the 30 s the command sleeps, so a command left running fails.
const WAIT_MS = 10000;
const POLL_MS = 50;

test('blocks a stop of a run as JSON on stdout at exit 0', (t) => {
  const run = makeStopRun(t);
  const hookRun = runHook(run.env, { session_id: run.sessionId, hook_event_name: 'Stop' });
  const output: unknown = JSON.parse(hookRun.stdout);

  assert.deepEqual([hookRun.status, hookRun.stderr], [0, '']);
  assert.partialDeepStrictEqual(output, { decision: 'block' });
});

test('blocks a stop of the run the marker names under another configuration directory', (t) => {
  const run = makeStopRun(t);
  const hookRun = runHook(
    { ...run.env, CLAUDE_CONFIG_DIR: join(makeTempDir(t), '.claude') },
    { session_id: run.sessionId, hook_event_name: 'Stop' },
  );

  assert.deepEqual([hookRun.status, hookRun.stderr], [0, '']);
  assert.partialDeepStrictEqual(JSON.parse(hookRun.stdout), { decision: 'block' });
});

test('exits 0 with no output for a stop with no run', (t) => {
  const { env } = makeStateDirs(t, PLUGIN);
  const hookRun = runHook(env, { session_id: 's1', hook_event_name: 'Stop' });

  assert.deepEqual([hookRun.status, hookRun.stdout, hookRun.stderr], [0, '', '']);
});

test('exits 0 naming the cause on stderr when stdin is no stop', (t) => {
  const hookRun = runHook(makeStateDirs(t, PLUGIN).env, { session_id: 's1' });

  assert.deepEqual([hookRun.status, hookRun.stdout], [0, '']);
  assert.equal(hookRun.stderr, 'yapus autonomia afk stop: stdin is not a Stop or StopFailure '
    + 'input with session_id; the stop is let through\n');
});

test('kills the running command and ends by the signal on SIGTERM', async (t) => {
  assert.deepEqual(await cutStop(t, 'SIGTERM'), { signal: 'SIGTERM', isCommandGone: true });
});

test('kills the running command and ends by the signal on SIGINT', async (t) => {
  assert.deepEqual(await cutStop(t, 'SIGINT'), { signal: 'SIGINT', isCommandGone: true });
});

test('kills the running command and ends by the signal on SIGHUP', async (t) => {
  assert.deepEqual(await cutStop(t, 'SIGHUP'), { signal: 'SIGHUP', isCommandGone: true });
});

test('exits 0 naming a data dir that names no plugin', (t) => {
  const hookRun = runHook(
    { ...makeStateDirs(t, PLUGIN).env, CLAUDE_PLUGIN_DATA: makeTempDir(t) },
    { session_id: 's1', hook_event_name: 'Stop' },
  );

  assert.deepEqual([hookRun.status, hookRun.stdout], [0, '']);
  assert.match(
    hookRun.stderr,
    /^yapus autonomia afk stop: the plugin data directory [^\n]* is not named /u,
  );
});

function runHook(env: NodeJS.ProcessEnv, fields: object) {
  return spawnSync('bash', [RUN_SH, 'claude/autonomia/afk/stop'], {
    cwd: import.meta.dirname,
    encoding: 'utf8',
    env,
    input: JSON.stringify(fields),
    timeout: SUBPROCESS_TIMEOUT_MS,
  });
}

// Starts the Stop hook's program on a stop of a run whose finish command
// writes its pid and sleeps, sends the program the signal once the command
// runs, and gives the signal that ended the program and whether the command
// is gone after it.
async function cutStop(t: TestContext, signal: NodeJS.Signals): Promise<{
  readonly signal: NodeJS.Signals | null;
  readonly isCommandGone: boolean;
}> {
  const run = makeStopRun(t);
  const pidFile = join(run.projectRoot, 'command.pid');

  writeFinish(run, {
    items: [{
      id: 'F1',
      text: 'sleeps',
      check: { kind: 'command', command: 'echo $$ > command.pid; exec sleep 30' },
    }],
    fences: [],
  });

  const program = spawn(process.execPath, [ENTRY], {
    env: run.env,
    stdio: ['pipe', 'ignore', 'ignore'],
  });
  const ended = new Promise<NodeJS.Signals | null>((resolve) => {
    program.on('exit', () => {
      resolve(program.signalCode);
    });
  });

  program.stdin.end(JSON.stringify({ session_id: run.sessionId, hook_event_name: 'Stop' }));
  const pid = await readPidFile(pidFile);

  assert.ok(pid > 0, 'the command wrote no pid');
  program.kill(signal);

  return { signal: await ended, isCommandGone: await isGone(pid) };
}

async function readPidFile(path: string): Promise<number> {
  const deadline = Date.now() + WAIT_MS;

  while (Date.now() < deadline && readIfWritten(path) === '') {
    await delay(POLL_MS);
  }

  return Number(readIfWritten(path));
}

function readIfWritten(path: string): string {
  return existsSync(path) ? readFileSync(path, 'utf8').trim() : '';
}

// Whether the process is gone within WAIT_MS; one that waits to be reaped
// counts as gone.
async function isGone(pid: number): Promise<boolean> {
  const deadline = Date.now() + WAIT_MS;

  while (Date.now() < deadline && isAlive(pid)) {
    await delay(POLL_MS);
  }

  return !isAlive(pid);
}

function isAlive(pid: number): boolean {
  const ps = spawnSync('ps', ['-o', 'stat=', '-p', String(pid)], { encoding: 'utf8' });

  return ps.status === 0 && !ps.stdout.trim().startsWith('Z');
}
