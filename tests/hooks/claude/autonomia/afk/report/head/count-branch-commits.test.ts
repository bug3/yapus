import assert from 'node:assert/strict';
import { type TestContext, test } from 'node:test';
import {
  countBranchCommits,
} from '../../../../../../../hooks/claude/autonomia/afk/report/head/count-branch-commits.ts';
import { makeTempDir } from '../../../../../../helpers/make-temp-dir.ts';
import { makeTempRepo } from '../../../../../../helpers/make-temp-repo.ts';
import { runGit } from '../../../../../../helpers/run-git.ts';

const PREFIX = 'refs/yapus/afk/2026-12-20T01-00-00Z/';

test('counts a commit two branches share once, the later branch with what it adds', (t) => {
  const { root, handover } = makeRepo(t, ['feat/x', 'feat/x-done']);

  commitOn(root, 'feat/x', 'a');
  commitOn(root, 'feat/x', 'b');
  runGit(['branch', 'feat/x-s02', 'feat/x'], root);
  commitOn(root, 'feat/x-s02', 'c');
  runGit(['branch', 'feat/other', handover], root);
  commitOn(root, 'feat/other', 'd');

  const counted = countBranchCommits(root, {
    first: { name: 'feat/x', tip: 'refs/heads/feat/x', base: handover },
    names: ['feat/gone'],
    restorePrefix: PREFIX,
    handoverCommit: handover,
  }, process.env);

  assert.deepEqual(counted, {
    total: 3,
    counts: [
      { name: 'feat/x', count: 2 },
      { name: 'feat/x-done', count: 0 },
      { name: 'feat/x-s02', count: 1 },
    ],
  });
});

test('counts a named branch from its copy under the restore point, else the handover', (t) => {
  const root = makeTempRepo(t);

  runGit(['commit', '--quiet', '--allow-empty', '--message', 'start'], root);

  const handover = runGit(['rev-parse', 'HEAD'], root).trim();

  runGit(['branch', 'feat/a', handover], root);
  commitOn(root, 'feat/a', 'before the handover');
  runGit(['update-ref', `${ PREFIX }heads/feat/a`, 'refs/heads/feat/a'], root);
  commitOn(root, 'feat/a', 'after the handover');
  runGit(['branch', 'feat/b', handover], root);
  commitOn(root, 'feat/b', 'new');

  const counted = countBranchCommits(root, {
    first: undefined,
    names: ['feat/a', 'feat/b'],
    restorePrefix: PREFIX,
    handoverCommit: handover,
  }, process.env);

  assert.deepEqual(counted, {
    total: 2,
    counts: [{ name: 'feat/a', count: 1 }, { name: 'feat/b', count: 1 }],
  });
});

test('counts none with no branch', (t) => {
  const { root, handover } = makeRepo(t, []);

  assert.deepEqual(
    countBranchCommits(
      root,
      { first: undefined, names: [], restorePrefix: PREFIX, handoverCommit: handover },
      process.env,
    ),
    { total: 0, counts: [] },
  );
});

test('throws when git fails', (t) => {
  const root = makeTempDir(t);

  assert.throws(
    () => countBranchCommits(
      root,
      { first: undefined, names: [], restorePrefix: PREFIX, handoverCommit: 'HEAD' },
      process.env,
    ),
    /^Error: git for-each-ref /u,
  );
});

// A repository with one commit, the handover, and each branch made there with
// its copy under the restore point.
function makeRepo(
  t: TestContext,
  branches: readonly string[],
): { readonly root: string; readonly handover: string } {
  const root = makeTempRepo(t);

  runGit(['commit', '--quiet', '--allow-empty', '--message', 'start'], root);

  const handover = runGit(['rev-parse', 'HEAD'], root).trim();

  for (const branch of branches) {
    runGit(['branch', branch, handover], root);
    runGit(['update-ref', `${ PREFIX }heads/${ branch }`, handover], root);
  }

  return { root, handover };
}

// Moves the branch by one empty commit, with no checkout.
function commitOn(root: string, branch: string, message: string): void {
  const ref = `refs/heads/${ branch }`;
  const commit = runGit(['commit-tree', `${ ref }^{tree}`, '-p', ref, '-m', message], root);

  runGit(['update-ref', ref, commit.trim()], root);
}
