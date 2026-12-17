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

test('reads the defect path of a REWORK line that cites a second location', () => {
  const paths = ['words.ts'];

  assert.equal(verdict('REWORK\nwords.ts:2 repeats else.ts:9 here', paths), 'REWORK');
  assert.equal(verdict('REWORK\nelse.ts:9 repeats words.ts:2 here', paths), undefined);
});

test('reads the defect path of a file whose name holds a colon', () => {
  const paths = ['notes:2 draft.md'];

  assert.equal(verdict('REWORK\nnotes:2 draft.md:5 see a.ts:3 here', paths), 'REWORK');
  assert.equal(verdict('REWORK\nnotes:2 wrong heading', paths), undefined);
});

test('keeps nearby unchanged declarations in a review when the whole patch fits', (t) => {
  const lab = makeLab(t);
  const file = join(lab.cwd, 'src/words.ts');
  const code = `const DEFAULT = 5;\n${ '// independent line\n'.repeat(24) }`;

  writeFileSync(file, code);
  runGit(['add', 'src/words.ts'], lab.cwd);
  runGit(['commit', '-qm', 'test(project): add an unchanged default'], lab.cwd);
  writeFileSync(file, `${ code }export const count = DEFAULT;\n`);
  const { text } = readChange(lab.cwd, lab.env);

  assert.match(text, /^ const DEFAULT = 5;$/m);
  assert.match(text, /\+export const count = DEFAULT;/);
});

test('keeps the complete compact diff when adding context would exceed the limit', (t) => {
  const lab = makeLab(t);
  const file = join(lab.cwd, 'src/words.ts');
  const code = (`// ${ 'a'.repeat(6000) }\n`).repeat(40);

  writeFileSync(file, code);
  runGit(['add', 'src/words.ts'], lab.cwd);
  runGit(['commit', '-qm', 'test(project): add long lines'], lab.cwd);
  writeFileSync(file, `${ code }export const count = 1;\n`);
  const { text } = readChange(lab.cwd, lab.env);

  assert.match(text, /\+export const count = 1;/);
  assert.ok(Buffer.byteLength(text) < 128 * 1024);
  writeFileSync(file, code + 'b'.repeat(150000));
  assert.throws(() => readChange(lab.cwd, lab.env), /incomplete/);
});
