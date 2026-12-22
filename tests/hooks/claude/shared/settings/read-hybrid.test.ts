import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { tryReadHybrid } from '../../../../../hooks/shared/settings/hybrid/read-hybrid.ts';
import { makeTempDir } from '../../../../helpers/make-temp-dir.ts';

test('names the invalid session file even over a global on', (t) => {
  const dataDir = makeTempDir(t);
  const dir = join(dataDir, 'sessions', 's1', 'orchestra');
  const path = join(dir, 'hybrid');

  mkdirSync(join(dataDir, 'global', 'orchestra'), { recursive: true });
  writeFileSync(join(dataDir, 'global', 'orchestra', 'hybrid'), 'on');
  mkdirSync(dir, { recursive: true });
  writeFileSync(path, 'maybe');
  assert.deepEqual(tryReadHybrid(dataDir, 's1'), { kind: 'invalid', path });
});

test('names the global hybrid file it cannot read', (t) => {
  const dataDir = makeTempDir(t);
  const path = join(dataDir, 'global', 'orchestra', 'hybrid');

  mkdirSync(path, { recursive: true });

  const read = tryReadHybrid(dataDir, 's1');

  assert.equal(read.kind, 'unreadable');
  assert.ok(read.detail.startsWith(`cannot read ${ path }: EISDIR`));
});
