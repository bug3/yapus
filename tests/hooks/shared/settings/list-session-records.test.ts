import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  getSessionsDirectory,
  listSessionRecords,
} from '../../../../hooks/shared/settings/list-session-records.ts';
import { makeTempDir } from '../../../helpers/make-temp-dir.ts';

test('lists each file of a session\'s plugin folder with its id, plugin, name and path', (t) => {
  const dataDir = makeTempDir(t);
  const sessions = join(dataDir, 'sessions');
  const files = [
    ['s1', 'autonomia', 'afk.json'],
    ['s1', 'orchestra', 'mode'],
    ['s2', 'memento', 'record.json'],
  ];

  files.forEach(([id = '', plugin = '', name = '']) => {
    mkdirSync(join(sessions, id, plugin), { recursive: true });
    writeFileSync(join(sessions, id, plugin, name), '');
  });

  assert.equal(getSessionsDirectory(dataDir), sessions);
  assert.deepEqual(
    listSessionRecords(dataDir).sort((a, b) => (a.path < b.path ? -1 : 1)),
    files.map(([id = '', plugin = '', name = '']) => ({
      name,
      id,
      plugin,
      path: join(sessions, id, plugin, name),
    })),
  );
});

test('skips a file where a session or a plugin folder lies', (t) => {
  const dataDir = makeTempDir(t);
  const sessions = join(dataDir, 'sessions');

  mkdirSync(join(sessions, 's1'), { recursive: true });
  writeFileSync(join(sessions, 'notes'), '');
  writeFileSync(join(sessions, 's1', 'mode'), '');

  assert.deepEqual(listSessionRecords(dataDir), []);
});

test('throws for a state directory with no sessions directory', (t) => {
  assert.throws(() => listSessionRecords(makeTempDir(t)), { code: 'ENOENT' });
});
