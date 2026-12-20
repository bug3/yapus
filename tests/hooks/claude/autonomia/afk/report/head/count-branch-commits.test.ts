import assert from 'node:assert/strict';
import { chmodSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import {
  countBranchCommits,
} from '../../../../../../../hooks/claude/autonomia/afk/report/head/count-branch-commits.ts';
import { makeTempDir } from '../../../../../../helpers/make-temp-dir.ts';
import { makeTempRepo } from '../../../../../../helpers/make-temp-repo.ts';
import { runGit } from '../../../../../../helpers/run-git.ts';

const PREFIX = 'refs/yapus/afk/2026-12-20T01-00-00Z/';
const EXECUTABLE = 0o755;

test('counts a commit two branches share once, the later branch with what it adds', (t) => {
  const { root, handover } = makeRepo(t, ['feat/x', 'feat/x-s1']);

  commitOn(root, 'feat/x', 'a');
  commitOn(root, 'feat/x', 'b');
  runGit(['branch', 'feat/x-s02', 'feat/x'], root);
  commitOn(root, 'feat/x-s02', 'c');
  runGit(['branch', 'feat/other', handover], root);
  commitOn(root, 'feat/other', 'd');

  const counted = countBranchCommits(root, {
    first: { name: 'feat/x', tip: 'refs/heads/feat/x', base: handover },
    names: ['feat/gone'],
    last: undefined,
    rowIds: ['S1', 'S2'],
    restorePrefix: PREFIX,
    handoverCommit: handover,
  }, process.env);

  assert.deepEqual(counted, {
    total: 3,
    counts: [
      { name: 'feat/x', count: 2 },
      { name: 'feat/x-s02', count: 1 },
      { name: 'feat/x-s1', count: 0 },
    ],
  });
});

test('counts no branch whose name adds to a plan branch\'s anything but a row id', (t) => {
  const { root, handover } = makeRepo(t, ['feat/x']);

  commitOn(root, 'feat/x', 'a');

  for (const name of ['feat/x-export', 'feat/x-s3', 'feat/x-s2-extra', 'feat/xs2']) {
    runGit(['branch', name, handover], root);
    commitOn(root, name, name);
  }

  const counted = countBranchCommits(root, {
    first: { name: 'feat/x', tip: 'refs/heads/feat/x', base: handover },
    names: [],
    last: undefined,
    rowIds: ['S2'],
    restorePrefix: PREFIX,
    handoverCommit: handover,
  }, process.env);

  assert.deepEqual(counted, { total: 1, counts: [{ name: 'feat/x', count: 1 }] });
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
    last: undefined,
    rowIds: [],
    restorePrefix: PREFIX,
    handoverCommit: handover,
  }, process.env);

  assert.deepEqual(counted, {
    total: 2,
    counts: [{ name: 'feat/a', count: 1 }, { name: 'feat/b', count: 1 }],
  });
});

test('counts the last branch after the others, unless one of them has its name', (t) => {
  const { root, handover } = makeRepo(t, ['feat/x', 'wip']);

  commitOn(root, 'feat/x', 'a');
  commitOn(root, 'wip', 'b');

  const count = (last: string): unknown => countBranchCommits(root, {
    first: { name: 'feat/x', tip: 'refs/heads/feat/x', base: handover },
    names: [],
    last: { name: last, tip: 'refs/heads/wip', base: handover },
    rowIds: ['S1'],
    restorePrefix: PREFIX,
    handoverCommit: handover,
  }, process.env);

  assert.deepEqual([count('wip'), count('feat/x')], [
    { total: 2, counts: [{ name: 'feat/x', count: 1 }, { name: 'wip', count: 1 }] },
    { total: 1, counts: [{ name: 'feat/x', count: 1 }] },
  ]);
});

test('counts every branch at the tip it had when the count began', (t) => {
  const { root, handover } = makeRepo(t, ['feat/x']);

  commitOn(root, 'feat/x', 'a');
  commitOn(root, 'feat/x', 'b');

  const counted = countBranchCommits(root, {
    first: undefined,
    names: ['feat/x'],
    last: undefined,
    rowIds: [],
    restorePrefix: PREFIX,
    handoverCommit: handover,
  }, getMovingEnv(t, 'feat/x'));

  assert.deepEqual(counted, { total: 2, counts: [{ name: 'feat/x', count: 2 }] });
});

test('counts none with no branch', (t) => {
  const { root, handover } = makeRepo(t, []);

  assert.deepEqual(
    countBranchCommits(
      root,
      {
        first: undefined, names: [], last: undefined, rowIds: [], restorePrefix: PREFIX,
        handoverCommit: handover,
      },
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
      {
        first: undefined, names: [], last: undefined, rowIds: [], restorePrefix: PREFIX,
        handoverCommit: 'HEAD',
      },
      process.env,
    ),
    /^Error: git for-each-ref /u,
  );
});

// The environment of a git, first on PATH, that moves the branch by one
// commit right before the second git rev-list it runs, as a finisher that
// commits while the report counts, then runs the git PATH holds after it.
function getMovingEnv(t: TestContext, branch: string): NodeJS.ProcessEnv {
  const bin = makeTempDir(t);
  const seen = join(bin, 'seen');
  const ref = `refs/heads/${ branch }`;
  const script = [
    '#!/bin/sh',
    'next="${PATH#*:}"',
    'case " $* " in',
    '  *" rev-list "*)',
    `    if [ -e "${ seen }" ] && [ ! -e "${ seen }-moved" ]; then`,
    `      touch "${ seen }-moved"`,
    `      c="$(PATH="$next" git commit-tree "${ ref }^{tree}" -p "${ ref }" -m moved)"`,
    `      PATH="$next" git update-ref "${ ref }" "$c"`,
    '    fi',
    `    touch "${ seen }"`,
    '    ;;',
    'esac',
    'PATH="$next" exec git "$@"',
    '',
  ].join('\n');

  writeFileSync(join(bin, 'git'), script);
  chmodSync(join(bin, 'git'), EXECUTABLE);

  return { ...process.env, PATH: `${ bin }:${ process.env.PATH ?? '' }` };
}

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
