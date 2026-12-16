import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { readChange } from '../../../hooks/codex/orchestra/review/read-change.ts';
import { verdict } from '../../../hooks/codex/orchestra/review/verdict.ts';
import { runGit } from '../../helpers/run-git.ts';
import { makeLab } from '../fixtures/make-lab.ts';

test('refuses no diff and covers both sides of a real rename', (t) => {
  const lab = makeLab(t);

  assert.throws(() => readChange(lab.cwd, lab.env), /empty/);
  runGit(['mv', 'src/words.ts', 'src/renamed.ts'], lab.cwd);

  const before = readChange(lab.cwd, lab.env);

  assert.deepEqual(before.paths.toSorted(), ['src/renamed.ts', 'src/words.ts']);
  writeFileSync(join(lab.cwd, 'src/renamed.ts'), 'changed\n');
  assert.notEqual(readChange(lab.cwd, lab.env).tree, before.tree);
});

test('requires an exact verdict and a concrete defect on REWORK', () => {
  assert.equal(verdict('APPROVE', ['words.ts']), 'APPROVE');
  assert.equal(verdict('not APPROVE', ['words.ts']), undefined);
  assert.equal(verdict('REWORK', ['words.ts']), undefined);
  assert.equal(verdict('REWORK\nelse.ts:1 wrong index', ['words.ts']), undefined);
  assert.equal(verdict('REWORK\nwords.ts:2 index becomes the radix', ['words.ts']), 'REWORK');
});
