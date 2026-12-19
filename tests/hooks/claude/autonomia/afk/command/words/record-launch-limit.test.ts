import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import {
  recordLaunchLimit,
  restoreLaunchLimit,
} from '../../../../../../../hooks/claude/autonomia/afk/command/words/record-launch-limit.ts';
import {
  getLimitRecordPath,
} from '../../../../../../../hooks/claude/shared/afk/state/get-run-state-path.ts';
import { makeTempDir } from '../../../../../../helpers/make-temp-dir.ts';

const SESSION_ID = 's1';
const RUN_LIMIT = '200\n';

test('puts back the text the session\'s limit file held and removes the record', (t) => {
  const dataDir = makeTempDir(t);
  const limit = getLimitPath(dataDir);

  mkdirSync(dirname(limit), { recursive: true });
  writeFileSync(limit, '150\n');
  recordLaunchLimit(dataDir, SESSION_ID, RUN_LIMIT);
  mkdirSync(dirname(limit), { recursive: true });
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

  recordLaunchLimit(dataDir, SESSION_ID, RUN_LIMIT);
  mkdirSync(dirname(limit), { recursive: true });
  writeFileSync(limit, RUN_LIMIT);
  restoreLaunchLimit(dataDir, SESSION_ID, 0);

  assert.equal(existsSync(limit), false);
});

test('leaves the limit file as it is with no record', (t) => {
  const dataDir = makeTempDir(t);

  mkdirSync(dirname(getLimitPath(dataDir)), { recursive: true });
  writeFileSync(getLimitPath(dataDir), RUN_LIMIT);
  restoreLaunchLimit(dataDir, SESSION_ID, 0);

  assert.equal(readFileSync(getLimitPath(dataDir), 'utf8'), RUN_LIMIT);
});

test('leaves the limit file as it is with a record it cannot read', (t) => {
  const dataDir = makeTempDir(t);

  mkdirSync(dirname(getLimitPath(dataDir)), { recursive: true });
  writeFileSync(getLimitPath(dataDir), RUN_LIMIT);
  mkdirSync(dirname(getLimitRecordPath(dataDir, SESSION_ID)), { recursive: true });
  writeFileSync(
    getLimitRecordPath(dataDir, SESSION_ID),
    '{"text":150,"left":{"text":"200\\n"}}\n',
  );
  restoreLaunchLimit(dataDir, SESSION_ID, 0);

  assert.deepEqual(
    [
      readFileSync(getLimitPath(dataDir), 'utf8'),
      existsSync(getLimitRecordPath(dataDir, SESSION_ID)),
    ],
    [RUN_LIMIT, true],
  );
});

test('puts back the limit of a record written before the start kept what it left', (t) => {
  const dataDir = makeTempDir(t);
  const limit = getLimitPath(dataDir);

  mkdirSync(dirname(limit), { recursive: true });
  writeFileSync(limit, RUN_LIMIT);
  mkdirSync(dirname(getLimitRecordPath(dataDir, SESSION_ID)), { recursive: true });
  writeFileSync(getLimitRecordPath(dataDir, SESSION_ID), '{"text":"150\\n"}\n');
  restoreLaunchLimit(dataDir, SESSION_ID, 40);

  assert.deepEqual(
    [readFileSync(limit, 'utf8'), existsSync(getLimitRecordPath(dataDir, SESSION_ID))],
    ['190\n', false],
  );
});

test('adds the run\'s launches to the limit file the session had before the run', (t) => {
  const dataDir = makeTempDir(t);
  const limit = getLimitPath(dataDir);

  mkdirSync(dirname(limit), { recursive: true });
  writeFileSync(limit, '150\n');
  recordLaunchLimit(dataDir, SESSION_ID, RUN_LIMIT);
  mkdirSync(dirname(limit), { recursive: true });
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

  recordLaunchLimit(dataDir, SESSION_ID, RUN_LIMIT);
  mkdirSync(dirname(limit), { recursive: true });
  writeFileSync(limit, RUN_LIMIT);
  restoreLaunchLimit(dataDir, SESSION_ID, 150);

  assert.equal(readFileSync(limit, 'utf8'), '210\n');
});

test('adds the run\'s launches to the limit for every session with no session file', (t) => {
  const dataDir = makeTempDir(t);

  mkdirSync(join(dataDir, 'global', 'orchestra'), { recursive: true });
  writeFileSync(join(dataDir, 'global', 'orchestra', 'launch-limit'), '500\n');
  recordLaunchLimit(dataDir, SESSION_ID, undefined);
  restoreLaunchLimit(dataDir, SESSION_ID, 10);

  assert.equal(readFileSync(getLimitPath(dataDir), 'utf8'), '510\n');
});

test('puts back a limit file holding no whole number though the run made launches', (t) => {
  const dataDir = makeTempDir(t);
  const limit = getLimitPath(dataDir);

  mkdirSync(dirname(limit), { recursive: true });
  writeFileSync(limit, 'many\n');
  recordLaunchLimit(dataDir, SESSION_ID, RUN_LIMIT);
  mkdirSync(dirname(limit), { recursive: true });
  writeFileSync(limit, RUN_LIMIT);
  restoreLaunchLimit(dataDir, SESSION_ID, 5);

  assert.equal(readFileSync(limit, 'utf8'), 'many\n');
});

test('leaves a limit the person set during the run and removes the record', (t) => {
  const dataDir = makeTempDir(t);
  const limit = getLimitPath(dataDir);

  mkdirSync(dirname(limit), { recursive: true });
  writeFileSync(limit, '150\n');
  recordLaunchLimit(dataDir, SESSION_ID, RUN_LIMIT);
  mkdirSync(dirname(limit), { recursive: true });
  writeFileSync(limit, '500\n');
  restoreLaunchLimit(dataDir, SESSION_ID, 40);

  assert.deepEqual(
    [readFileSync(limit, 'utf8'), existsSync(getLimitRecordPath(dataDir, SESSION_ID))],
    ['500\n', false],
  );
});

test('leaves a limit file the person wrote where the start left none', (t) => {
  const dataDir = makeTempDir(t);
  const limit = getLimitPath(dataDir);

  mkdirSync(join(dataDir, 'global', 'orchestra'), { recursive: true });
  writeFileSync(join(dataDir, 'global', 'orchestra', 'launch-limit'), '500\n');
  recordLaunchLimit(dataDir, SESSION_ID, undefined);
  mkdirSync(dirname(limit), { recursive: true });
  writeFileSync(limit, '50\n');
  restoreLaunchLimit(dataDir, SESSION_ID, 10);

  assert.deepEqual(
    [readFileSync(limit, 'utf8'), existsSync(getLimitRecordPath(dataDir, SESSION_ID))],
    ['50\n', false],
  );
});

test('leaves no limit file where the person removed the one the start left', (t) => {
  const dataDir = makeTempDir(t);
  const limit = getLimitPath(dataDir);

  mkdirSync(dirname(limit), { recursive: true });
  writeFileSync(limit, '150\n');
  recordLaunchLimit(dataDir, SESSION_ID, RUN_LIMIT);
  mkdirSync(dirname(limit), { recursive: true });
  writeFileSync(limit, RUN_LIMIT);
  rmSync(limit);
  restoreLaunchLimit(dataDir, SESSION_ID, 40);

  assert.deepEqual(
    [existsSync(limit), existsSync(getLimitRecordPath(dataDir, SESSION_ID))],
    [false, false],
  );
});

function getLimitPath(dataDir: string): string {
  return join(dataDir, 'sessions', SESSION_ID, 'orchestra', 'launch-limit');
}
