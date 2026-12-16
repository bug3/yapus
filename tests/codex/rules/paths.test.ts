import assert from 'node:assert/strict';
import { test } from 'node:test';
import { shellPaths } from '../../../hooks/codex/ordo/paths/shell-paths.ts';

test('reads only explicit file operands in simple quoted or ranged reads', () => {
  assert.deepEqual(shellPaths('cat "src/a b.ts" src/b.md'), ['src/a b.ts', 'src/b.md']);
  assert.deepEqual(shellPaths("sed -n '2,8p' 'src/b.ts'"), ['src/b.ts']);
  assert.deepEqual(shellPaths('head -n 4 -- src/a.ts'), ['src/a.ts']);
  assert.deepEqual(shellPaths('rg -n "x.ts" src/a.ts src/b.ts'), ['src/a.ts', 'src/b.ts']);
  assert.deepEqual(shellPaths('cd src && cat words.ts'), ['src/words.ts']);
});

test('never infers a safe read from scripts, substitutions or partial parsing', () => {
  assert.equal(shellPaths('eval "cat hidden.ts"'), undefined);
  assert.equal(shellPaths('cat $(find .)'), undefined);
  assert.equal(shellPaths('cat file.ts | node change.ts'), undefined);
  assert.equal(shellPaths('sed -i s/A/B/ src/a.ts'), undefined);
  assert.equal(shellPaths('rg PATTERN'), undefined);
});
