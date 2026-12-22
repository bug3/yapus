import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  getHybridLines, PLACES,
} from '../../../../../hooks/claude/shared/hybrid/get-hybrid-lines.ts';
import { makeTempDir } from '../../../../helpers/make-temp-dir.ts';

const FOLDER = join(import.meta.dirname, '../../../../../hooks/claude/shared/hybrid/places');

for (const place of PLACES) {
  test(`gives the text of ${ place } without the last line break in hybrid mode`, (t) => {
    const dataDir = makeTempDir(t);
    const dir = join(dataDir, 'global', 'orchestra');
    const text = readFileSync(join(FOLDER, `${ place }.md`), 'utf8');

    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'hybrid'), 'on');
    assert.equal(getHybridLines({ dataDir, sessionId: 's1' }, place), text.trimEnd());
  });
}
