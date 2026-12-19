import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import {
  readSessionRecord,
} from '../../../../../../hooks/claude/contextus/decisions/store/read-session-record.ts';
import {
  writeSessionRecord,
} from '../../../../../../hooks/claude/memento/decisions/store/write-session-record.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';

const RECORD_DIRECTORY = '/home/a/.claude/.yapus/decisions';

test('reads the directory the session\'s file names', (t) => {
  const dataDir = makeTempDir(t);

  writeSessionRecord(dataDir, 's1', RECORD_DIRECTORY);

  assert.deepEqual(
    readSessionRecord(dataDir, 's1'),
    { kind: 'directory', directory: RECORD_DIRECTORY },
  );
});

test('reads missing with the path when the session has no file', (t) => {
  const dataDir = makeTempDir(t);

  assert.deepEqual(readSessionRecord(dataDir, 's1'), {
    kind: 'missing',
    path: join(dataDir, 'sessions', 's1', 'memento', 'record.json'),
  });
});

test('reads missing for another session\'s file', (t) => {
  const dataDir = makeTempDir(t);

  writeSessionRecord(dataDir, 's2', RECORD_DIRECTORY);

  assert.equal(readSessionRecord(dataDir, 's1').kind, 'missing');
});

test('reads a failure when the file is not JSON', (t) => {
  const dataDir = writeRecordText(t, '{"recordDirectory":');

  assert.deepEqual(
    readSessionRecord(dataDir, 's1'),
    { kind: 'failure', detail: 'the file is not JSON' },
  );
});

for (const [name, text] of [
  ['holds no object', '[]'],
  ['names no recordDirectory', '{}'],
  ['names a recordDirectory that is not a string', '{"recordDirectory":7}'],
  ['names a relative recordDirectory', '{"recordDirectory":".claude/.yapus/decisions"}'],
  ['names an empty recordDirectory', '{"recordDirectory":""}'],
] as const) {
  test(`reads a failure when the file ${ name }`, (t) => {
    const dataDir = writeRecordText(t, text);

    assert.deepEqual(
      readSessionRecord(dataDir, 's1'),
      { kind: 'failure', detail: 'the file names no absolute recordDirectory' },
    );
  });
}

test('reads a failure with the system\'s cause when the file cannot be read', (t) => {
  const dataDir = makeTempDir(t);
  const path = join(dataDir, 'sessions', 's1', 'memento', 'record.json');

  mkdirSync(path, { recursive: true });

  const read = readSessionRecord(dataDir, 's1');

  assert.ok(read.kind === 'failure' && read.detail.startsWith('EISDIR: '));
});

// The data dir whose session file s1 holds the text.
function writeRecordText(t: TestContext, text: string): string {
  const dataDir = makeTempDir(t);

  mkdirSync(join(dataDir, 'sessions', 's1', 'memento'), { recursive: true });
  writeFileSync(join(dataDir, 'sessions', 's1', 'memento', 'record.json'), text);

  return dataDir;
}
