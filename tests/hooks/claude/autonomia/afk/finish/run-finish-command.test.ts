import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import {
  type CommandPlace,
  runFinishCommand,
} from '../../../../../../hooks/claude/autonomia/afk/finish/run-finish-command.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';

const LIMIT_SECONDS = 60;
// Long enough for bash to start and write its first lines on a loaded machine.
const BRIEF_LIMIT_SECONDS = 2;
// Well below the 30 s a left child sleeps, so the test fails if the check
// waits for it.
const QUICK_MS = 10000;
const GONE_MS = 5000;
const POLL_MS = 50;
const MS_PER_SECOND = 1000;

test('runs from the project root and gives the exit code and the output', async (t) => {
  const projectRoot = makeTempDir(t);
  const ran = await runFinishCommand(
    'pwd -P; sleep 0.2; echo to-stderr >&2; exit 3',
    at(projectRoot),
    LIMIT_SECONDS,
  );

  assert.deepEqual(ran, {
    kind: 'exit',
    exitCode: 3,
    tail: `${ realpathSync(projectRoot) }\nto-stderr`,
  });
});

test('keeps the last 20 lines of the output', async (t) => {
  const ran = await runFinishCommand('seq 1 100', at(makeTempDir(t)), LIMIT_SECONDS);
  const lines = [...Array.from({ length: 20 }).keys()].map((index) => String(81 + index));

  assert.deepEqual(ran, { kind: 'exit', exitCode: 0, tail: lines.join('\n') });
});

test('gives the command an empty stdin', async (t) => {
  const ran = await runFinishCommand('cat; echo read', at(makeTempDir(t)), LIMIT_SECONDS);

  assert.deepEqual(ran, { kind: 'exit', exitCode: 0, tail: 'read' });
});

test('kills the process group at the limit', async (t) => {
  const projectRoot = makeTempDir(t);
  const started = Date.now();
  const ran = await runFinishCommand(
    'echo started; sleep 30 & echo $! > child.pid; wait',
    at(projectRoot),
    BRIEF_LIMIT_SECONDS,
  );

  assert.deepEqual(ran, { kind: 'timeout', tail: 'started' });
  assert.ok(Date.now() - started < QUICK_MS);
  assert.equal(await isGone(readPid(projectRoot)), true);
});

test('kills what the command left running once its shell exits', async (t) => {
  const projectRoot = makeTempDir(t);
  const started = Date.now();
  const ran = await runFinishCommand(
    'sleep 30 & echo $! > child.pid; echo done',
    at(projectRoot),
    LIMIT_SECONDS,
  );

  assert.deepEqual(ran, { kind: 'exit', exitCode: 0, tail: 'done' });
  assert.ok(Date.now() - started < QUICK_MS);
  assert.equal(await isGone(readPid(projectRoot)), true);
});

test('ends the wait at the limit when a process outside the group holds the output', async (t) => {
  const started = Date.now();
  const ran = await runFinishCommand(
    "node -e \"require('node:child_process').spawn('sleep', ['30'], "
      + "{ detached: true, stdio: ['ignore', 1, 2] }).unref()\"; echo done",
    at(makeTempDir(t)),
    1,
  );

  assert.deepEqual(ran, { kind: 'exit', exitCode: 0, tail: 'done' });
  assert.ok(Date.now() - started < QUICK_MS);
});

test('ends the wait soon after the shell though a process outside the group holds the output', {
  timeout: 20000,
}, async (t) => {
  const ran = await runFinishCommand(
    "node -e \"require('node:child_process').spawn('sleep', ['30'], "
      + "{ detached: true, stdio: ['ignore', 1, 2] }).unref()\"; echo done",
    at(makeTempDir(t)),
    600,
  );

  assert.deepEqual(ran, { kind: 'exit', exitCode: 0, tail: 'done' });
});

test('times out near the limit when a process outside the group holds the output', async (t) => {
  const started = Date.now();
  const ran = await runFinishCommand(
    "node -e \"require('node:child_process').spawn('sleep', ['30'], "
      + "{ detached: true, stdio: ['ignore', 1, 2] }).unref()\"; echo started; sleep 30",
    at(makeTempDir(t)),
    BRIEF_LIMIT_SECONDS,
  );

  assert.deepEqual(ran, { kind: 'timeout', tail: 'started' });
  assert.ok(Date.now() - started < (BRIEF_LIMIT_SECONDS + 1) * MS_PER_SECOND);
});

test('runs the command in the environment of its place', async (t) => {
  const place = { projectRoot: makeTempDir(t), env: { ...process.env, AFK_PROBE: 'given' } };
  const ran = await runFinishCommand('echo "$AFK_PROBE"', place, LIMIT_SECONDS);

  assert.deepEqual(ran, { kind: 'exit', exitCode: 0, tail: 'given' });
});

test('gives no exit code when a signal ends the shell', async (t) => {
  const ran = await runFinishCommand('kill -TERM $$', at(makeTempDir(t)), LIMIT_SECONDS);

  assert.deepEqual(ran, { kind: 'exit', exitCode: undefined, tail: '' });
});

function at(projectRoot: string): CommandPlace {
  return { projectRoot, env: process.env };
}

function readPid(projectRoot: string): number {
  return Number(readFileSync(join(projectRoot, 'child.pid'), 'utf8').trim());
}

// Whether the process is gone within GONE_MS: a killed process may take a
// moment to end on a loaded machine, and one that waits to be reaped counts
// as gone.
async function isGone(pid: number): Promise<boolean> {
  const deadline = Date.now() + GONE_MS;

  while (Date.now() < deadline) {
    if (!isAlive(pid)) {
      return true;
    }

    await delay(POLL_MS);
  }

  return !isAlive(pid);
}

function isAlive(pid: number): boolean {
  const ps = spawnSync('ps', ['-o', 'stat=', '-p', String(pid)], { encoding: 'utf8' });

  return ps.status === 0 && !ps.stdout.trim().startsWith('Z');
}
