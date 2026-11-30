import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { test } from 'node:test';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';
import { makeStopRun } from './make-stop-run.ts';

const HOOKS = join(import.meta.dirname, '..', '..', '..', '..', '..', '..', 'hooks');
const RUN_SH = join(HOOKS, 'run.sh');
const SUBPROCESS_TIMEOUT_MS = 20000;

test('blocks a stop of a run as JSON on stdout at exit 0', (t) => {
  const run = makeStopRun(t);
  const hookRun = runHook(run.dataDir, { session_id: run.sessionId, hook_event_name: 'Stop' });
  const output: unknown = JSON.parse(hookRun.stdout);

  assert.deepEqual([hookRun.status, hookRun.stderr], [0, '']);
  assert.partialDeepStrictEqual(output, { decision: 'block' });
});

test('exits 0 with no output for a stop with no run', (t) => {
  const hookRun = runHook(makeTempDir(t), { session_id: 's1', hook_event_name: 'Stop' });

  assert.deepEqual([hookRun.status, hookRun.stdout, hookRun.stderr], [0, '', '']);
});

test('exits 0 naming the cause on stderr when stdin is no stop', (t) => {
  const hookRun = runHook(makeTempDir(t), { session_id: 's1' });

  assert.deepEqual([hookRun.status, hookRun.stdout], [0, '']);
  assert.equal(hookRun.stderr, 'yapus delegator afk stop: stdin is not a Stop or StopFailure '
    + 'input with session_id; the stop is let through\n');
});

function runHook(dataDir: string, fields: object) {
  return spawnSync('bash', [RUN_SH, 'claude/delegator/afk/stop'], {
    cwd: import.meta.dirname,
    encoding: 'utf8',
    env: { ...process.env, CLAUDE_PLUGIN_DATA: dataDir },
    input: JSON.stringify(fields),
    timeout: SUBPROCESS_TIMEOUT_MS,
  });
}
