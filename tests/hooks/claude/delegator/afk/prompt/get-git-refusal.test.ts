import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { type TestContext, test } from 'node:test';
import {
  getGitRefusal,
} from '../../../../../../hooks/claude/delegator/afk/prompt/get-git-refusal.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';
import { makeTempRepo } from '../../../../../helpers/make-temp-repo.ts';
import { runGit } from '../../../../../helpers/run-git.ts';

test('passes a work tree with no operation in progress', (t) => {
  assert.equal(getGitRefusal(makeCommittedRepo(t), process.env), undefined);
});

test('passes a subdirectory of a work tree', (t) => {
  const root = makeCommittedRepo(t);
  const subdirectory = join(root, 'app');

  mkdirSync(subdirectory);

  assert.equal(getGitRefusal(subdirectory, process.env), undefined);
});

test('refuses a directory outside a git work tree', (t) => {
  assert.equal(
    getGitRefusal(makeTempDir(t), process.env),
    '/afk starts only in a git work tree, since its restore point is a git commit; '
      + 'open the session in a repository',
  );
});

test('refuses the git directory itself', (t) => {
  assert.match(
    getGitRefusal(join(makeCommittedRepo(t), '.git'), process.env) ?? '',
    /^\/afk starts only in a git work tree/u,
  );
});

test('refuses a rebase in progress', (t) => {
  const root = makeCommittedRepo(t);

  mkdirSync(join(root, '.git', 'rebase-merge'));

  assert.equal(
    getGitRefusal(root, process.env),
    '/afk does not start while a rebase is in progress; finish or abort it, then type /afk again',
  );
});

test('refuses a cherry-pick in progress', (t) => {
  const root = makeCommittedRepo(t);

  writeFileSync(join(root, '.git', 'CHERRY_PICK_HEAD'), '');

  assert.match(getGitRefusal(root, process.env) ?? '', /while a cherry-pick is in progress/u);
});

test('refuses a bisect git started', (t) => {
  const root = makeCommittedRepo(t);

  runGit(['bisect', 'start'], root);

  assert.match(getGitRefusal(root, process.env) ?? '', /while a bisect is in progress/u);
});

test('refuses a revert in progress in a linked work tree', (t) => {
  const root = makeCommittedRepo(t);
  const linked = join(makeTempDir(t), 'linked');

  runGit(['worktree', 'add', '--quiet', linked], root);
  const revertHead = runGit(['rev-parse', '--git-path', 'REVERT_HEAD'], linked).trim();

  writeFileSync(resolve(linked, revertHead), '');

  assert.deepEqual(
    [getGitRefusal(root, process.env), getGitRefusal(linked, process.env)],
    [
      undefined,
      '/afk does not start while a revert is in progress; finish or abort it, then type /afk '
        + 'again',
    ],
  );
});

function makeCommittedRepo(t: TestContext): string {
  const root = makeTempRepo(t);

  runGit(['commit', '--quiet', '--allow-empty', '--message', 'start'], root);

  return root;
}
