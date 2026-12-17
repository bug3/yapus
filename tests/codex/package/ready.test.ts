import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { buildMarket } from '../../../hooks/codex/package/build-market.ts';
import { readHook } from '../../../hooks/codex/session/read-hook.ts';
import { handleEvent, isActive } from '../../../hooks/codex/session/run-hook.ts';
import { readRecord } from '../../../hooks/shared/files/read-record.ts';
import { writeRecord } from '../../../hooks/shared/files/write-record.ts';
import { makeLab } from '../fixtures/make-lab.ts';

test('keys readiness to the thread and initial project and expires it on exit', (t) => {
  const lab = makeLab(t);
  const directory = join(lab.root, 'market');

  buildMarket(directory);

  const env = { ...lab.env, PLUGIN_ROOT: join(directory, 'plugins/ordo') };
  const start = readHook({
    cwd: lab.cwd, session_id: 'fresh', hook_event_name: 'SessionStart',
  }, env);

  assert.equal(isActive(start.runtime, 'ordo', lab.cwd), false);
  handleEvent(start);
  assert.equal(isActive(start.runtime, 'ordo', lab.cwd), true);
  assert.equal(isActive(start.runtime, 'ordo', lab.root), false);
  assert.equal(isActive(start.runtime, 'memento', lab.cwd), false);
  handleEvent({ ...start, event: 'SessionEnd' });
  assert.equal(isActive(start.runtime, 'ordo', lab.cwd), false);
});

test('rejects incompatible receipts without replacing them', (t) => {
  const lab = makeLab(t);
  const directory = join(lab.root, 'market');

  buildMarket(directory);

  const env = { ...lab.env, PLUGIN_ROOT: join(directory, 'plugins/ordo') };
  const input = { cwd: lab.cwd, session_id: 'old', hook_event_name: 'SessionStart' };
  const start = readHook(input, env);

  const stamp = join(start.runtime, 'ordo/active.json');

  writeRecord(stamp, { format: 2 });
  assert.throws(() => readHook(input, env), /incompatible/);
  assert.deepEqual(readRecord(stamp), { format: 2 });
  assert.throws(() => readHook({ ...input, session_id: '../old' }, env), /session id/);
});
