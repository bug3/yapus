import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { makeTempDir } from '../../helpers/make-temp-dir.ts';
import { getCrossingImports } from '../../repository/hook-imports/get-crossing-imports.ts';

test('forbids Codex and Claude from importing one another even through shared code', (t) => {
  const root = makeTempDir(t);
  const imports = ['codex', 'claude', 'shared'].map((name) => {
    const file = `hooks/${ name }/unsafe.ts`;
    const target = name === 'codex' ? 'claude' : 'codex';

    mkdirSync(join(root, 'hooks', name), { recursive: true });
    writeFileSync(join(root, file), `import '../${ target }/unsafe.ts';\n`);

    return file;
  });

  assert.equal(getCrossingImports(root, imports).length, 3);
});
