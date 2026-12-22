import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { isHybridOn } from '../../../../../hooks/shared/settings/hybrid/is-hybrid-on.ts';
import { makeTempDir } from '../../../../helpers/make-temp-dir.ts';

test('leaves hybrid off when orchestra is off', (t) => {
  const dataDir = makeTempDir(t);
  const dir = join(dataDir, 'global', 'orchestra');

  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'hybrid'), 'on');
  writeFileSync(join(dir, 'mode'), 'off');
  assert.equal(isHybridOn(dataDir, 's1'), false);
});
