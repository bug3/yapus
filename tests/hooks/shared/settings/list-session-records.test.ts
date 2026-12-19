import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  getSessionsDirectory,
  listSessionRecords,
} from '../../../../hooks/shared/settings/list-session-records.ts';
import { makeTempDir } from '../../../helpers/make-temp-dir.ts';

test('lists each entry with its name, the id before its first underscore and its path', (t) => {
  const dataDir = makeTempDir(t);
  const sessions = join(dataDir, 'sessions');
  const names = ['s1_afk.json', 'a_b_afk.json', '_afk.json', 'notes'];

  mkdirSync(sessions);
  names.forEach((name) => {
    writeFileSync(join(sessions, name), '');
  });

  assert.equal(getSessionsDirectory(dataDir), sessions);
  assert.deepEqual(
    listSessionRecords(dataDir).sort((a, b) => (a.name < b.name ? -1 : 1)),
    [
      { name: '_afk.json', id: '', path: join(sessions, '_afk.json') },
      { name: 'a_b_afk.json', id: 'a', path: join(sessions, 'a_b_afk.json') },
      { name: 'notes', id: 'notes', path: join(sessions, 'notes') },
      { name: 's1_afk.json', id: 's1', path: join(sessions, 's1_afk.json') },
    ],
  );
});

test('throws for a state directory with no sessions directory', (t) => {
  assert.throws(() => listSessionRecords(makeTempDir(t)), { code: 'ENOENT' });
});
