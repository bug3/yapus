import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import {
  withFinishLock,
} from '../../../../../../hooks/claude/delegator/afk/finish/with-finish-lock.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';

const LOCK = 'finish-results.json.lock';
const CHECK_MS = 300;
// Older than the 1800 s every command of a check may take together and its
// overhead.
const OLD_SECONDS = 3 * 60 * 60;
// Past the 2 s a lock may name no process.
const EMPTY_OLD_SECONDS = 10;
// A test whose lock is never taken over fails instead of waiting for good.
const BOUNDED = { timeout: 10000 };

test('runs two checks started at once one after the other', BOUNDED, async (t) => {
  const runDirectory = makeTempDir(t);
  const events: string[] = [];

  async function check(name: string): Promise<void> {
    events.push(`${ name } start`);
    await delay(CHECK_MS);
    events.push(`${ name } end`);
  }

  await Promise.all([
    withFinishLock(runDirectory, async () => check('first')),
    withFinishLock(runDirectory, async () => check('second')),
  ]);

  assert.deepEqual(events, ['first start', 'first end', 'second start', 'second end']);
});

test('waits while a live process holds the lock, then checks', BOUNDED, async (t) => {
  const runDirectory = makeTempDir(t);
  const lock = join(runDirectory, LOCK);
  let hasChecked = false;

  writeFileSync(lock, String(process.pid));
  const checked = withFinishLock(runDirectory, () => {
    hasChecked = true;

    return Promise.resolve();
  });

  await delay(CHECK_MS);
  const hasCheckedWhileHeld = hasChecked;

  rmSync(lock);
  await checked;

  assert.deepEqual([hasCheckedWhileHeld, hasChecked], [false, true]);
});

test('gives up past its wait while a live process holds the lock', BOUNDED, async (t) => {
  const runDirectory = makeTempDir(t);
  const lock = join(runDirectory, LOCK);
  let hasChecked = false;

  writeFileSync(lock, String(process.pid));
  const result = await withFinishLock(runDirectory, () => {
    hasChecked = true;

    return Promise.resolve('checked');
  }, Date.now() + CHECK_MS);

  assert.deepEqual(
    [result, hasChecked, readFileSync(lock, 'utf8')],
    [undefined, false, String(process.pid)],
  );
});

test('takes a free lock past its wait', async (t) => {
  const runDirectory = makeTempDir(t);
  const result = await withFinishLock(
    runDirectory,
    () => Promise.resolve('checked'),
    Date.now() - CHECK_MS,
  );

  assert.equal(result, 'checked');
});

test('takes over a lock whose process has ended', BOUNDED, async (t) => {
  const runDirectory = makeTempDir(t);
  const { pid } = spawnSync('true');

  writeFileSync(join(runDirectory, LOCK), String(pid));

  assert.equal(await withFinishLock(runDirectory, () => Promise.resolve('checked')), 'checked');
});

test('takes over a lock older than any check can take', BOUNDED, async (t) => {
  const runDirectory = makeTempDir(t);
  const lock = join(runDirectory, LOCK);
  const old = Date.now() / 1000 - OLD_SECONDS;

  writeFileSync(lock, String(process.pid));
  utimesSync(lock, old, old);

  assert.equal(await withFinishLock(runDirectory, () => Promise.resolve('checked')), 'checked');
});

test('waits on a new lock that names no process and takes over an old one', BOUNDED, async (t) => {
  const runDirectory = makeTempDir(t);
  const lock = join(runDirectory, LOCK);
  const old = Date.now() / 1000 - EMPTY_OLD_SECONDS;
  let hasChecked = false;

  writeFileSync(lock, '');
  const checked = withFinishLock(runDirectory, () => {
    hasChecked = true;

    return Promise.resolve();
  });

  await delay(CHECK_MS);
  const hasCheckedWhileNew = hasChecked;

  utimesSync(lock, old, old);
  await checked;

  assert.deepEqual([hasCheckedWhileNew, hasChecked], [false, true]);
});

test('holds the lock with its process id while it checks and removes it after', async (t) => {
  const runDirectory = makeTempDir(t);
  const lock = join(runDirectory, LOCK);
  const holder = await withFinishLock(
    runDirectory,
    () => Promise.resolve(readFileSync(lock, 'utf8')),
  );

  await assert.rejects(withFinishLock(
    runDirectory,
    () => Promise.reject(new Error('crashed')),
  ), /crashed/);

  assert.deepEqual([holder, existsSync(lock)], [String(process.pid), false]);
});

test('checks a run directory that does not exist with no lock', async (t) => {
  const runDirectory = join(makeTempDir(t), 'gone');

  assert.equal(await withFinishLock(runDirectory, () => Promise.resolve('checked')), 'checked');
});
