import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Leaf } from '../../../../../hooks/shared/settings/resolve-setting.ts';
import { writeSetting } from '../../../../../hooks/shared/settings/write-setting.ts';
import { makeTempDir } from '../../../../helpers/make-temp-dir.ts';

const WORD: Leaf = { plugin: 'orchestra', name: 'word' };

test('writes the session file and makes its directory', (t) => {
  const dataDir = makeTempDir(t);
  const change = { choice: 'on', isGlobal: false };
  const path = writeSetting({ dataDir, sessionId: 's1' }, WORD, change);

  assert.equal(path, join(dataDir, 'sessions', 's1', 'orchestra', 'word'));
  assert.equal(readFileSync(path, 'utf8'), 'on\n');
  assert.equal(existsSync(join(dataDir, 'global', 'orchestra', 'word')), false);
});

test('writes the global file for a global change', (t) => {
  const dataDir = makeTempDir(t);
  const change = { choice: 42, isGlobal: true };
  const path = writeSetting({ dataDir, sessionId: 's1' }, WORD, change);

  assert.equal(path, join(dataDir, 'global', 'orchestra', 'word'));
  assert.equal(readFileSync(path, 'utf8'), '42\n');
  assert.equal(existsSync(join(dataDir, 'sessions')), false);
});
