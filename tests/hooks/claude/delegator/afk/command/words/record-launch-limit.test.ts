import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import {
  recordLaunchLimit,
  restoreLaunchLimit,
} from '../../../../../../../hooks/claude/delegator/afk/command/words/record-launch-limit.ts';
import {
  getLimitRecordPath,
} from '../../../../../../../hooks/claude/delegator/afk/state/get-run-state-path.ts';
import { makeTempDir } from '../../../../../../helpers/make-temp-dir.ts';

const SESSION_ID = 's1';
const RUN_LIMIT = '200\n';

test('puts back the text the session\'s limit file held and removes the record', (t) => {
  const dataDir = makeTempDir(t);
  const limit = getLimitPath(dataDir);

  mkdirSync(dirname(limit), { recursive: true });
  writeFileSync(limit, '150\n');
  recordLaunchLimit(dataDir, SESSION_ID);
  writeFileSync(limit, RUN_LIMIT);
  restoreLaunchLimit(dataDir, SESSION_ID, 0);

  assert.deepEqual(
    [readFileSync(limit, 'utf8'), existsSync(getLimitRecordPath(dataDir, SESSION_ID))],
    ['150\n', false],
  );
});

test('removes the limit file of a session that had none', (t) => {
  const dataDir = makeTempDir(t);
  const limit = getLimitPath(dataDir);

  recordLaunchLimit(dataDir, SESSION_ID);
  writeFileSync(limit, RUN_LIMIT);
  restoreLaunchLimit(dataDir, SESSION_ID, 0);

  assert.equal(existsSync(limit), false);
});

test('leaves the limit file as it is with no record', (t) => {
  const dataDir = makeTempDir(t);

  mkdirSync(join(dataDir, 'sessions'), { recursive: true });
  writeFileSync(getLimitPath(dataDir), RUN_LIMIT);
  restoreLaunchLimit(dataDir, SESSION_ID, 0);

  assert.equal(readFileSync(getLimitPath(dataDir), 'utf8'), RUN_LIMIT);
});

test('leaves the limit file as it is with a record it cannot read', (t) => {
  const dataDir = makeTempDir(t);

  mkdirSync(join(dataDir, 'sessions'), { recursive: true });
  writeFileSync(getLimitPath(dataDir), RUN_LIMIT);
  writeFileSync(getLimitRecordPath(dataDir, SESSION_ID), '{"text":150}\n');
  restoreLaunchLimit(dataDir, SESSION_ID, 0);

  assert.equal(readFileSync(getLimitPath(dataDir), 'utf8'), RUN_LIMIT);
});

test('adds the run\'s launches to the limit file the session had before the run', (t) => {
  const dataDir = makeTempDir(t);
  const limit = getLimitPath(dataDir);

  mkdirSync(dirname(limit), { recursive: true });
  writeFileSync(limit, '150\n');
  recordLaunchLimit(dataDir, SESSION_ID);
  writeFileSync(limit, RUN_LIMIT);
  restoreLaunchLimit(dataDir, SESSION_ID, 40);

  assert.deepEqual(
    [readFileSync(limit, 'utf8'), existsSync(getLimitRecordPath(dataDir, SESSION_ID))],
    ['190\n', false],
  );
});

test('adds the run\'s launches to the default limit of a session that had no file', (t) => {
  const dataDir = makeTempDir(t);
  const limit = getLimitPath(dataDir);

  recordLaunchLimit(dataDir, SESSION_ID);
  writeFileSync(limit, RUN_LIMIT);
  restoreLaunchLimit(dataDir, SESSION_ID, 150);

  assert.equal(readFileSync(limit, 'utf8'), '210\n');
});

test('adds the run\'s launches to the limit for every session with no session file', (t) => {
  const dataDir = makeTempDir(t);

  mkdirSync(join(dataDir, 'sessions'), { recursive: true });
  writeFileSync(join(dataDir, 'launch-limit'), '500\n');
  recordLaunchLimit(dataDir, SESSION_ID);
  restoreLaunchLimit(dataDir, SESSION_ID, 10);

  assert.equal(readFileSync(getLimitPath(dataDir), 'utf8'), '510\n');
});

test('puts back a limit file holding no whole number though the run made launches', (t) => {
  const dataDir = makeTempDir(t);
  const limit = getLimitPath(dataDir);

  mkdirSync(dirname(limit), { recursive: true });
  writeFileSync(limit, 'many\n');
  recordLaunchLimit(dataDir, SESSION_ID);
  writeFileSync(limit, RUN_LIMIT);
  restoreLaunchLimit(dataDir, SESSION_ID, 5);

  assert.equal(readFileSync(limit, 'utf8'), 'many\n');
});

function getLimitPath(dataDir: string): string {
  return join(dataDir, 'sessions', `${ SESSION_ID }.launch-limit`);
}
