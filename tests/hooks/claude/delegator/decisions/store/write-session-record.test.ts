import assert from 'node:assert/strict';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  writeSessionRecord,
} from '../../../../../../hooks/claude/delegator/decisions/store/write-session-record.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';

const RECORD_DIRECTORY = '/home/a/.claude/.yapus/decisions';

test('writes the record directory as canonical JSON to the session\'s file', (t) => {
  const dataDir = makeTempDir(t);

  writeSessionRecord(dataDir, 's1', RECORD_DIRECTORY);

  assert.equal(
    readFileSync(join(dataDir, 'sessions', 's1_record.json'), 'utf8'),
    `{\n  "recordDirectory": "${ RECORD_DIRECTORY }"\n}\n`,
  );
});

test('creates the sessions directory and leaves no other file', (t) => {
  const dataDir = makeTempDir(t);

  writeSessionRecord(dataDir, 's1', RECORD_DIRECTORY);

  assert.deepEqual(readdirSync(join(dataDir, 'sessions')), ['s1_record.json']);
});

test('replaces the directory written before', (t) => {
  const dataDir = makeTempDir(t);

  writeSessionRecord(dataDir, 's1', '/old/.yapus/decisions');
  writeSessionRecord(dataDir, 's1', RECORD_DIRECTORY);

  assert.equal(
    readFileSync(join(dataDir, 'sessions', 's1_record.json'), 'utf8'),
    `{\n  "recordDirectory": "${ RECORD_DIRECTORY }"\n}\n`,
  );
});

test('throws and leaves no staging file when the rename fails', (t) => {
  const dataDir = makeTempDir(t);

  // A directory in the file's place, which the staging file cannot replace.
  mkdirSync(join(dataDir, 'sessions', 's1_record.json', 'held'), { recursive: true });

  assert.throws(() => {
    writeSessionRecord(dataDir, 's1', RECORD_DIRECTORY);
  });
  assert.deepEqual(readdirSync(join(dataDir, 'sessions')), ['s1_record.json']);
});

test('throws when the sessions directory cannot be made', (t) => {
  const dataDir = makeTempDir(t);

  writeFileSync(join(dataDir, 'sessions'), '');

  assert.throws(() => {
    writeSessionRecord(dataDir, 's1', RECORD_DIRECTORY);
  });
});
