import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { projectIdentity } from '../../../hooks/shared/history/project-identity.ts';
import { treeStamp } from '../../../hooks/shared/history/tree-stamp.ts';
import { runGit } from '../../helpers/run-git.ts';
import { makeLab } from '../fixtures/make-lab.ts';

test('uses the common Git directory for history and the worktree for checks', (t) => {
  const { cwd, root, env } = makeLab(t);
  const second = join(root, 'second');
  const clone = join(root, 'clone');

  runGit(['worktree', 'add', '-q', '-b', 'second', second], cwd);
  runGit(['clone', '-q', '--no-local', cwd, clone], root);
  runGit(['remote', 'add', 'origin', cwd], cwd);

  const original = projectIdentity(join(cwd, 'src'), env);
  const worktree = projectIdentity(second, env);

  assert.equal(original.id, worktree.id);
  assert.notEqual(original.id, projectIdentity(clone, env).id);
  assert.notEqual(original.directory, worktree.directory);
  assert.notEqual(treeStamp(original, env).digest, treeStamp(worktree, env).digest);
});

test('invalidates checks on index changes, unstaged changes and untracked contents', (t) => {
  const { cwd, env } = makeLab(t);
  const identity = projectIdentity(cwd, env);
  const capture = () => treeStamp(identity, env).digest;
  const file = join(cwd, 'more');
  const clean = capture();

  writeFileSync(file, 'first');
  const extra = capture();

  writeFileSync(file, 'other');
  const edited = capture();

  runGit(['add', 'more'], cwd);
  const staged = capture();

  writeFileSync(file, 'third');

  assert.equal(new Set([clean, extra, edited, staged, capture()]).size, 5);
});
