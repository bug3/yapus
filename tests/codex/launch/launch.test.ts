import assert from 'node:assert/strict';
import { type ChildProcess, fork } from 'node:child_process';
import { once } from 'node:events';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  reserve, settle, snapshot,
} from '../../../hooks/codex/orchestra/jobs/ledger.ts';
import { withLock } from '../../../hooks/shared/files/with-lock.ts';
import { makeTempDir } from '../../helpers/make-temp-dir.ts';

const REQUEST = {
  call: 'first', role: 'diff-reviewer', limit: 1, capacity: 2,
  tree: 'tree', generation: 1,
} as const;
const LIMIT_MS = 5000;
// Long enough for both writers to pass the open gate and reach the ledger.
const HOLD_MS = 300;

function writer(dir: string, gate: string, call: string): ChildProcess {
  return fork(join(import.meta.dirname, 'race/main.ts'), [dir, gate, call], {
    timeout: LIMIT_MS,
  });
}

// A writer that ends without its message fails the wait when the limit passes.
async function message(child: ChildProcess): Promise<unknown> {
  const sent: unknown[] = await once(child, 'message', {
    signal: AbortSignal.timeout(LIMIT_MS),
  });

  return sent[0];
}

test('one total launch survives duplicate calls and serial completion', (t) => {
  const dir = makeTempDir(t);
  const first = reserve(dir, REQUEST);

  assert.equal(first.kind, 'reserved');
  assert.equal(reserve(dir, REQUEST).kind, 'duplicate');
  assert.equal(settle(dir, first.id, { generation: 1, state: 'failed' }), true);
  assert.equal(reserve(dir, { ...REQUEST, call: 'other' }).kind, 'over-limit');
  assert.equal(snapshot(dir).jobs.length, 1);
});

test('a stale completion cannot replace a fresh verdict', (t) => {
  const dir = makeTempDir(t);
  const first = reserve(dir, REQUEST);

  assert.equal(settle(dir, first.id, { generation: 0, state: 'completed' }), false);
  assert.equal(settle(dir, first.id, { generation: 1, state: 'cancelled' }), true);
  assert.equal(settle(dir, first.id, { generation: 1, state: 'completed' }), false);
  assert.equal(snapshot(dir).jobs[0]?.state, 'cancelled');
});

test('two processes racing for the final slot create one job', async (t) => {
  const dir = makeTempDir(t);
  const gate = join(makeTempDir(t), 'open');
  const one = writer(dir, gate, 'one');
  const two = writer(dir, gate, 'two');

  await Promise.all([message(one), message(two)]);
  const kinds = Promise.all([message(one), message(two)]);
  // Both writers reach the ledger while this process holds its lock.
  const early = withLock(dir, () => {
    writeFileSync(gate, '');
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, HOLD_MS);

    return snapshot(dir).jobs.length;
  });

  const outcomes = await kinds;

  assert.equal(early, 0);
  assert.deepEqual(outcomes.toSorted(), ['over-limit', 'reserved']);
  assert.equal(snapshot(dir).jobs.length, 1);
});
