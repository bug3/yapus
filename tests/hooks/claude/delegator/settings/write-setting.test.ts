import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { writeSetting } from '../../../../../hooks/claude/delegator/settings/write-setting.ts';
import { makeTempDir } from '../../../../helpers/make-temp-dir.ts';

test('writes the session file and makes its directory', (t) => {
  const dataDir = makeTempDir(t);
  const change = { choice: 'on', isGlobal: false };
  const path = writeSetting({ dataDir, sessionId: 's1' }, 'word', change);

  assert.equal(path, join(dataDir, 'sessions', 's1_word'));
  assert.equal(readFileSync(path, 'utf8'), 'on\n');
  assert.equal(existsSync(join(dataDir, 'word')), false);
});

test('writes the global file for a global change', (t) => {
  const dataDir = makeTempDir(t);
  const change = { choice: 42, isGlobal: true };
  const path = writeSetting({ dataDir, sessionId: 's1' }, 'word', change);

  assert.equal(path, join(dataDir, 'word'));
  assert.equal(readFileSync(path, 'utf8'), '42\n');
  assert.equal(existsSync(join(dataDir, 'sessions')), false);
});
