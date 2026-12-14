import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  STALE_LOCK_MS,
  withMarkerLock,
} from '../../../../../../hooks/claude/autonomia/afk/state/with-marker-lock.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';

const HOLD_MS = 300;
// Removes its first argument 300 ms on.
const LET_GO = 'setTimeout(() => require("node:fs").rmSync(process.argv[1]), 300);';

test('runs the action under a lock it removes after', (t) => {
  const marker = join(makeTempDir(t), 'afk-active');
  const isLocked = withMarkerLock(marker, () => existsSync(`${ marker }.lock`));

  assert.deepEqual([isLocked, existsSync(`${ marker }.lock`)], [true, false]);
});

test('removes the lock when the action throws', (t) => {
  const marker = join(makeTempDir(t), 'afk-active');

  assert.throws(() => withMarkerLock(marker, () => {
    throw new Error('broken');
  }), /broken/u);
  assert.equal(existsSync(`${ marker }.lock`), false);
});

test('waits for a lock another process holds', async (t) => {
  const marker = join(makeTempDir(t), 'afk-active');
  const lock = `${ marker }.lock`;

  writeFileSync(lock, '');

  const holder = spawn(process.execPath, ['-e', LET_GO, lock], { stdio: 'ignore' });
  const exited = once(holder, 'exit');
  const before = Date.now();

  withMarkerLock(marker, () => undefined);
  await exited;

  assert.ok(Date.now() - before >= HOLD_MS - 50);
});

test('takes over a lock older than any holder keeps it', (t) => {
  const marker = join(makeTempDir(t), 'afk-active');
  const lock = `${ marker }.lock`;
  const old = (Date.now() - STALE_LOCK_MS - 1000) / 1000;

  writeFileSync(lock, '');
  utimesSync(lock, old, old);

  assert.equal(withMarkerLock(marker, () => 'ran'), 'ran');
  assert.equal(existsSync(lock), false);
});
