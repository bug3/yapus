import assert from 'node:assert/strict';
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  removeSessionRecord,
} from '../../../../../../hooks/claude/delegator/decisions/store/remove-session-record.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';

test('removes the session\'s file and leaves the other sessions\' files', (t) => {
  const dataDir = makeTempDir(t);

  mkdirSync(join(dataDir, 'sessions'));
  writeFileSync(join(dataDir, 'sessions', 's1_record.json'), '{}\n');
  writeFileSync(join(dataDir, 'sessions', 's2_record.json'), '{}\n');
  removeSessionRecord(dataDir, 's1');

  assert.deepEqual(readdirSync(join(dataDir, 'sessions')), ['s2_record.json']);
});

test('creates nothing when the session has no file', (t) => {
  const dataDir = makeTempDir(t);

  removeSessionRecord(dataDir, 's1');

  assert.deepEqual(readdirSync(dataDir), []);
});

test('throws when a directory stands in the file\'s place', (t) => {
  const dataDir = makeTempDir(t);

  mkdirSync(join(dataDir, 'sessions', 's1_record.json', 'held'), { recursive: true });

  assert.throws(() => {
    removeSessionRecord(dataDir, 's1');
  });
});
