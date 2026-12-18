import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  getRunStatePath,
} from '../../../../../../hooks/claude/shared/afk/state/get-run-state-path.ts';
import type { AfkRun } from '../../../shared/afk/helpers/make-afk-run.ts';
import { makeStopRun } from '../stop/make-stop-run.ts';

const HOOKS = join(import.meta.dirname, '..', '..', '..', '..', '..', '..', 'hooks');
const RUN_SH = join(HOOKS, 'run.sh');
// Well below the minute of the first delay, so a program that waits fails.
const SUBPROCESS_TIMEOUT_MS = 20000;
const SECOND_MS = 1000;
const ENDED_AT = '2026-12-18T10:00:30.000Z';

test('exits 0 with no output on a failure whose delay passes the deadline', (t) => {
  const now = Date.now();
  const run = makeStopRun(t, {
    state: {
      startedAt: new Date(now - 60 * SECOND_MS).toISOString(),
      deadline: new Date(now + 30 * SECOND_MS).toISOString(),
    },
  });
  const hookRun = runWake(run);

  assert.deepEqual([hookRun.status, hookRun.stdout, hookRun.stderr], [0, '', '']);
});

test('exits 0 with no output on a failure of an ended run', (t) => {
  const run = makeStopRun(t, { state: { endedAt: ENDED_AT, endReason: 'off' } });
  const hookRun = runWake(run);

  assert.deepEqual([hookRun.status, hookRun.stdout, hookRun.stderr], [0, '', '']);
});

test('exits 0 with no output on a failure in plan mode', (t) => {
  const run = makeStopRun(t);
  const hookRun = runWake(run, { permission_mode: 'plan' });

  assert.deepEqual([hookRun.status, hookRun.stdout, hookRun.stderr], [0, '', '']);
});

test('exits 0 with the cause on stderr when the run state cannot be read', (t) => {
  const run = makeStopRun(t);
  const path = getRunStatePath(run.dataDir, run.sessionId);

  // A directory in place of the state makes its read throw EISDIR.
  rmSync(path);
  mkdirSync(path);

  const hookRun = runWake(run);

  assert.deepEqual([hookRun.status, hookRun.stdout], [0, '']);
  assert.match(
    hookRun.stderr,
    /^yapus autonomia afk wake: the run cannot be read: .*EISDIR.*; the session is not woken\n$/u,
  );
});

test('exits 0 with no output on stdin that is not JSON', (t) => {
  const run = makeStopRun(t);
  const hookRun = spawnSync('bash', [RUN_SH, 'claude/autonomia/afk/wake'], {
    cwd: import.meta.dirname,
    encoding: 'utf8',
    env: run.env,
    input: 'not json',
    timeout: SUBPROCESS_TIMEOUT_MS,
  });

  assert.deepEqual([hookRun.status, hookRun.stdout, hookRun.stderr], [0, '', '']);
});

// The wake program run through run.sh on a StopFailure of the run's session,
// with the input's fields replaced by the given ones.
function runWake(run: AfkRun, fields: object = {}) {
  const failure = {
    session_id: run.sessionId,
    hook_event_name: 'StopFailure',
    permission_mode: 'default',
    error: 'server_error',
    ...fields,
  };

  return spawnSync('bash', [RUN_SH, 'claude/autonomia/afk/wake'], {
    cwd: import.meta.dirname,
    encoding: 'utf8',
    env: run.env,
    input: JSON.stringify(failure),
    timeout: SUBPROCESS_TIMEOUT_MS,
  });
}
