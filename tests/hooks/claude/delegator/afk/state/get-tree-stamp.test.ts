import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  getTreeStamp,
} from '../../../../../../hooks/claude/delegator/afk/state/get-tree-stamp.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';
import { makeTempFiles } from '../../../../../helpers/make-temp-repo.ts';
import { runGit } from '../../../../../helpers/run-git.ts';

const FILES = [
  { path: 'a.md', text: 'a\n' },
  { path: 'src/b.ts', text: 'b\n' },
];
const TREE_ID = /^[0-9a-f]{40}$/u;

test('gives a tree id, the same again for an unchanged tree', (t) => {
  const root = makeTempFiles(t, FILES);
  const first = getTreeStamp(root);

  assert.deepEqual([TREE_ID.test(first), getTreeStamp(root)], [true, first]);
});

test('gives equal stamps for equal trees, committed or untracked', (t) => {
  const committed = makeTempFiles(t, FILES);
  const untracked = makeTempFiles(t, FILES);

  runGit(['add', '--all'], committed);
  runGit(['commit', '--quiet', '--message', 'files'], committed);

  assert.equal(getTreeStamp(committed), getTreeStamp(untracked));
});

test('differs after an untracked file changes', (t) => {
  const root = makeTempFiles(t, FILES);
  const before = getTreeStamp(root);

  writeFileSync(join(root, 'src/b.ts'), 'b changed\n');

  assert.notEqual(getTreeStamp(root), before);
});

test('differs after a staged file changes in the working tree', (t) => {
  const root = makeTempFiles(t, FILES);

  runGit(['add', '--all'], root);

  const before = getTreeStamp(root);

  writeFileSync(join(root, 'a.md'), 'a changed\n');

  assert.notEqual(getTreeStamp(root), before);
});

test('stays equal after an ignored file changes', (t) => {
  const root = makeTempFiles(t, [...FILES, { path: '.gitignore', text: '*.log\n' }]);
  const before = getTreeStamp(root);

  writeFileSync(join(root, 'build.log'), 'ignored\n');

  assert.equal(getTreeStamp(root), before);
});

test('differs after a tracked file an ignore rule matches changes', (t) => {
  const root = makeTempFiles(t, [...FILES, { path: '.gitignore', text: '*.lock\n' }]);

  writeFileSync(join(root, 'deps.lock'), 'one\n');
  runGit(['add', '--force', 'deps.lock'], root);

  const before = getTreeStamp(root);

  writeFileSync(join(root, 'deps.lock'), 'two\n');

  assert.notEqual(getTreeStamp(root), before);
});

test('leaves the repository\'s index as it is', (t) => {
  const root = makeTempFiles(t, FILES);

  runGit(['add', 'a.md'], root);
  getTreeStamp(root);

  assert.equal(runGit(['ls-files'], root), 'a.md\n');
});

test('throws outside a git work tree', (t) => {
  assert.throws(() => getTreeStamp(makeTempDir(t)), /git rev-parse --git-path index/u);
});
