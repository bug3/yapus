import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { spawnWithInput } from '../../../../../../hooks/shared/spawn/spawn-with-input.ts';
import {
  countStopFailures,
  readStopFailures,
} from '../../../../../../hooks/claude/autonomia/afk/wake/count-stop-failures.ts';
import { recordAgentRow } from '../../../../../../hooks/claude/orchestra/record-agent-row.ts';
import { isRecord } from '../../../../../../hooks/shared/is-record.ts';
import {
  readRunRows,
} from '../../../../../../hooks/claude/shared/afk/record/read-run-rows.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';
import { makeStateDirs } from '../../../../../helpers/state/make-state-dirs.ts';
import { writeFinish } from '../finish/write-finish.ts';
import { makeStopRun } from './make-stop-run.ts';
import type { AfkRun } from '../../../shared/afk/helpers/make-afk-run.ts';

const HOOKS = join(import.meta.dirname, '..', '..', '..', '..', '..', '..', 'hooks');
const RUN_SH = join(HOOKS, 'run.sh');
const ENTRY = join(HOOKS, 'claude/autonomia/afk/stop/main.ts');
const SUBPROCESS_TIMEOUT_MS = 20000;
const PLUGIN = { plugin: 'autonomia', origin: 'inline' } as const;
// Well below the 30 s the command sleeps, so a command left running fails.
const WAIT_MS = 10000;
const POLL_MS = 50;
const SECOND_MS = 1000;
const EXECUTABLE = 0o755;
const PLAN = '2026-12/topic';
const PASSING = {
  items: [{ id: 'F1', text: 'passes', check: { kind: 'command', command: 'true' } }],
  fences: [],
};
const SUBAGENT = {
  background_tasks: [
    { id: 'a1', type: 'subagent', status: 'running', description: 'work' },
  ],
};

test('blocks a stop of a run as JSON on stdout at exit 0', (t) => {
  const run = makeStopRun(t);
  const hookRun = runHook(run.env, { session_id: run.sessionId, hook_event_name: 'Stop' });
  const output: unknown = JSON.parse(hookRun.stdout);

  assert.deepEqual([hookRun.status, hookRun.stderr], [0, '']);
  assert.partialDeepStrictEqual(output, { decision: 'block' });
  assert.equal(getSystemMessage(hookRun.stdout), undefined);
});

test('blocks a stop with the ready rows of the plan and shows nothing on screen', (t) => {
  const run = makeStopRun(t, { state: { plan: PLAN, planSource: 'prompt-log' } });
  const path = join(run.projectRoot, '.yapus', 'plans', PLAN, 'plan.md');

  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, '## Slices\n\n| Id | Files | Needs |\n|---|---|---|\n'
    + '| S1 | `a.ts` | none |\n| S2 | `b.ts` | none |\n');
  recordAgentRow(run.dataDir, {
    time: run.state.startedAt,
    hook: 'launch',
    sessionId: run.sessionId,
    subject: 'orchestra:finisher',
    allowed: true,
    reason: '',
    description: '[deep] S1 build a',
    toolUseId: 'toolu_1',
    promptId: undefined,
    model: undefined,
    effort: undefined,
    callerId: undefined,
  });
  const hookRun = runHook(run.env, { session_id: run.sessionId, hook_event_name: 'Stop' });

  assert.deepEqual([hookRun.status, hookRun.stderr], [0, '']);
  const output: unknown = JSON.parse(hookRun.stdout);
  const reason = isRecord(output) ? String(output.reason) : '';

  assert.partialDeepStrictEqual(output, { decision: 'block' });
  assert.equal(
    reason.split('\n').at(-1),
    'the afk run goes on: these slices of the plan are ready and nobody builds them: '
      + 'S2. Start each now, in the background and in one message, or record with `record '
      + 'decide` why one waits; the Stop hook names each row once.',
  );
  assert.equal(getSystemMessage(hookRun.stdout), undefined);
});

test('blocks a stop with the direction facts and shows their line on screen', (t) => {
  const startedAt = new Date(Date.now() - 31 * 60 * SECOND_MS).toISOString();
  const run = makeStopRun(t, { state: { startedAt } });
  const hookRun = runHook(run.env, { session_id: run.sessionId, hook_event_name: 'Stop' });
  const output: unknown = JSON.parse(hookRun.stdout);
  const reason = isRecord(output) ? output.reason : undefined;

  assert.deepEqual([hookRun.status, hookRun.stderr], [0, '']);
  assert.partialDeepStrictEqual(output, { decision: 'block' });
  assert.match(String(reason), /^the afk run's direction check at .+Z, every 30 minutes: /mu);
  assert.match(
    String(getSystemMessage(hookRun.stdout)),
    /^afk direction check at \d{4}-\d{2}-\d{2}T\d{2}:\d{2}Z: no finish check has run\.$/u,
  );
});

test('shows the end once as systemMessage beside the block when the run finishes', (t) => {
  const run = makeStopRun(t);

  writeFinish(run, PASSING);

  assert.deepEqual(getScreenLines(run, withClaude(t, run.env)), [
    'The /afk run has ended (finished); this session is no longer in afk mode.',
    undefined,
  ]);
});

test('shows the end once as systemMessage when the run ends at its time limit', (t) => {
  const run = makeStopRun(t, { state: getPastState() });

  assert.deepEqual(getScreenLines(run, withClaude(t, run.env)), [
    'The /afk run has ended (time limit); this session is no longer in afk mode.',
    undefined,
  ]);
});

test('shows the end once as systemMessage when the ended run\'s report cannot be written', (t) => {
  const run = makeStopRun(t, { state: getPastState() });

  writeFileSync(join(run.state.runDirectory, 'refs.json'), '{');

  assert.deepEqual(getScreenLines(run, withClaude(t, run.env)), [
    'The /afk run has ended (time limit); this session is no longer in afk mode.',
    undefined,
  ]);
});

test('writes the end limit row from the first claude on PATH when the run ends', (t) => {
  const run = makeStopRun(t, { state: getPastState() });
  const hookRun = runHook(
    withClaude(t, run.env),
    { session_id: run.sessionId, hook_event_name: 'Stop' },
  );
  const rows = readRunRows(run.state.runDirectory).filter(({ kind }) => kind === 'limit');

  assert.deepEqual([hookRun.status, hookRun.stderr], [0, '']);
  assert.partialDeepStrictEqual(JSON.parse(hookRun.stdout), { decision: 'block' });
  assert.partialDeepStrictEqual(
    rows.map(({ fields }) => fields),
    [{ phase: 'end', lines: ['Current week (all models): 31% used'] }],
  );
});

test('shows no end past the deadline while a background subagent runs', (t) => {
  const run = makeStopRun(t, { state: getPastState() });
  const hookRun = runHook(
    run.env,
    { session_id: run.sessionId, hook_event_name: 'Stop', ...SUBAGENT },
  );
  const output: unknown = JSON.parse(hookRun.stdout);

  assert.partialDeepStrictEqual(output, { decision: 'block' });
  assert.equal(getSystemMessage(hookRun.stdout), undefined);
});

test('shows no end on a StopFailure past the deadline', (t) => {
  const run = makeStopRun(t, { state: getPastState() });
  const hookRun = runHook(
    run.env,
    { session_id: run.sessionId, hook_event_name: 'StopFailure', error: 'server_error' },
  );

  assert.deepEqual([hookRun.status, hookRun.stdout], [0, '']);
});

test('keeps the count of failed turns on a StopFailure and removes it at the next Stop', (t) => {
  const run = makeStopRun(t);
  const target = { dataDir: run.dataDir, sessionId: run.sessionId };

  countStopFailures(target, run.state.runId, run.state.startedAt);
  runHook(
    run.env,
    { session_id: run.sessionId, hook_event_name: 'StopFailure', error: 'server_error' },
  );
  const afterFailure = readStopFailures(target);

  runHook(run.env, { session_id: run.sessionId, hook_event_name: 'Stop' });

  assert.deepEqual(
    [afterFailure, readStopFailures(target)],
    [{ runId: run.state.runId, failures: 1, failedAt: run.state.startedAt }, undefined],
  );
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

// The systemMessage of the hook's answer to two stops of the run in a row in
// the environment, each undefined when the answer holds none.
function getScreenLines(run: AfkRun, env: NodeJS.ProcessEnv): unknown[] {
  return [0, 1].map(() => {
    const hookRun = runHook(env, { session_id: run.sessionId, hook_event_name: 'Stop' });

    assert.equal(hookRun.status, 0);

    return getSystemMessage(hookRun.stdout);
  });
}

// The systemMessage of the hook's stdout, undefined when it holds none or is
// empty.
function getSystemMessage(stdout: string): unknown {
  const output: unknown = stdout === '' ? undefined : JSON.parse(stdout);

  return typeof output === 'object' && output !== null && 'systemMessage' in output
    ? output.systemMessage
    : undefined;
}

// The environment with a claude first on PATH that prints one week line of
// claude -p /usage, so a stop that ends the run reads the weekly limit from
// it and starts no real claude.
function withClaude(t: TestContext, env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const bin = makeTempDir(t);
  const claude = join(bin, 'claude');

  writeFileSync(claude, '#!/bin/sh\nprintf \'  Current week (all models): 31%% used\\n\'\n');
  chmodSync(claude, EXECUTABLE);

  return { ...env, PATH: `${ bin }:${ env.PATH ?? '' }` };
}

// A deadline a second before now, so the run's stop is past it.
function getPastState(): { deadline: string } {
  return { deadline: new Date(Date.now() - SECOND_MS).toISOString() };
}

function runHook(env: NodeJS.ProcessEnv, fields: object) {
  return spawnWithInput('bash', [RUN_SH, 'claude/autonomia/afk/stop'], {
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
