import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import {
  readSessionRecord,
} from '../../../../../../hooks/claude/delegator/decisions/store/read-session-record.ts';
import {
  writeSessionRecord,
} from '../../../../../../hooks/claude/delegator/decisions/store/write-session-record.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';

const RECORD_DIRECTORY = '/home/a/.claude/.yapus/decisions';

interface RecordFile {
  readonly dataDir: string;
  readonly path: string;
}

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
    path: join(dataDir, 'sessions', 's1.record.json'),
  });
});

test('reads missing for another session\'s file', (t) => {
  const dataDir = makeTempDir(t);

  writeSessionRecord(dataDir, 's2', RECORD_DIRECTORY);

  assert.equal(readSessionRecord(dataDir, 's1').kind, 'missing');
});

test('reads a failure naming the file when it is not JSON', (t) => {
  const { dataDir, path } = writeRecordText(t, '{"recordDirectory":');

  assert.deepEqual(
    readSessionRecord(dataDir, 's1'),
    { kind: 'failure', detail: `${ path } is not JSON` },
  );
});

for (const [name, text] of [
  ['holds no object', '[]'],
  ['names no recordDirectory', '{}'],
  ['names a recordDirectory that is not a string', '{"recordDirectory":7}'],
  ['names a relative recordDirectory', '{"recordDirectory":".claude/.yapus/decisions"}'],
  ['names an empty recordDirectory', '{"recordDirectory":""}'],
] as const) {
  test(`reads a failure naming the file when it ${ name }`, (t) => {
    const { dataDir, path } = writeRecordText(t, text);

    assert.deepEqual(
      readSessionRecord(dataDir, 's1'),
      { kind: 'failure', detail: `${ path } names no absolute recordDirectory` },
    );
  });
}

test('reads a failure naming the file when it cannot be read', (t) => {
  const dataDir = makeTempDir(t);
  const path = join(dataDir, 'sessions', 's1.record.json');

  mkdirSync(path, { recursive: true });

  const read = readSessionRecord(dataDir, 's1');

  assert.ok(read.kind === 'failure' && read.detail.startsWith(`cannot read ${ path }: `));
});

function writeRecordText(t: TestContext, text: string): RecordFile {
  const dataDir = makeTempDir(t);
  const path = join(dataDir, 'sessions', 's1.record.json');

  mkdirSync(join(dataDir, 'sessions'));
  writeFileSync(path, text);

  return { dataDir, path };
}
