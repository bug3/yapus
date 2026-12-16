import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import {
  reserve, settle, snapshot,
} from '../../../hooks/codex/orchestra/jobs/ledger.ts';
import { makeTempDir } from '../../helpers/make-temp-dir.ts';

const REQUEST = {
  call: 'first', role: 'diff-reviewer', limit: 1, capacity: 2,
  tree: 'tree', generation: 1,
} as const;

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
  const entry = join(import.meta.dirname, 'race/main.ts');
  const run = (call: string) => promisify(execFile)(process.execPath, [entry, dir, call], {
    timeout: 5000,
  });
  const outcomes = await Promise.all([run('one'), run('two')]);

  assert.deepEqual(outcomes.map((outcome) => outcome.stdout).sort(), ['over-limit', 'reserved']);
  assert.equal(snapshot(dir).jobs.length, 1);
});
