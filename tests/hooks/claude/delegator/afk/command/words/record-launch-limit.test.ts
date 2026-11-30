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
  restoreLaunchLimit(dataDir, SESSION_ID);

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
  restoreLaunchLimit(dataDir, SESSION_ID);

  assert.equal(existsSync(limit), false);
});

test('leaves the limit file as it is with no record', (t) => {
  const dataDir = makeTempDir(t);

  mkdirSync(join(dataDir, 'sessions'), { recursive: true });
  writeFileSync(getLimitPath(dataDir), RUN_LIMIT);
  restoreLaunchLimit(dataDir, SESSION_ID);

  assert.equal(readFileSync(getLimitPath(dataDir), 'utf8'), RUN_LIMIT);
});

test('leaves the limit file as it is with a record it cannot read', (t) => {
  const dataDir = makeTempDir(t);

  mkdirSync(join(dataDir, 'sessions'), { recursive: true });
  writeFileSync(getLimitPath(dataDir), RUN_LIMIT);
  writeFileSync(getLimitRecordPath(dataDir, SESSION_ID), '{"text":150}\n');
  restoreLaunchLimit(dataDir, SESSION_ID);

  assert.equal(readFileSync(getLimitPath(dataDir), 'utf8'), RUN_LIMIT);
});

function getLimitPath(dataDir: string): string {
  return join(dataDir, 'sessions', `${ SESSION_ID }.launch-limit`);
}
