import assert from 'node:assert/strict';
import { rmSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import type { TestContext } from 'node:test';
import { test } from 'node:test';
import {
  STATE_TREE,
} from '../../../../../../hooks/claude/delegator/afk/command/start-run.ts';
import {
  getFenceChanges,
} from '../../../../../../hooks/claude/delegator/afk/report/get-fence-changes.ts';
import {
  getTreeStamp,
} from '../../../../../../hooks/claude/delegator/afk/state/get-tree-stamp.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';
import { makeTempFiles } from '../../../../../helpers/make-temp-repo.ts';
import { runGit } from '../../../../../helpers/run-git.ts';

type FenceChange = ReturnType<typeof getFenceChanges>[number];

const FILES: readonly { readonly path: string; readonly text: string }[] = [
  { path: 'docs/a.md', text: 'a\n' },
  { path: 'docs/deep/b.md', text: 'b\n' },
  { path: 'src/c.ts', text: 'c\n' },
  { path: '.gitignore', text: '*.log\n' },
];

test('names the paths under each fence added, changed or deleted since the restore', (t) => {
  const root = makeTempFiles(t, FILES);
  const workTree = getTreeStamp(root);
  const fences = [
    { text: 'docs', paths: ['docs'] },
    { text: 'markdown at the top of docs', paths: ['docs/*.md'] },
    { text: 'src', paths: ['src/'] },
    { text: 'logs', paths: ['*.log'] },
  ];

  writeFileSync(join(root, 'docs/a.md'), 'a changed\n');
  rmSync(join(root, 'docs/deep/b.md'));
  writeFileSync(join(root, 'docs/new.md'), 'new\n');
  writeFileSync(join(root, 'build.log'), 'ignored\n');

  assert.deepEqual(
    getFenceChanges(fences, { projectRoot: root, workTree, backups: [] }).map(getPaths),
    [
      [['docs/a.md', 'docs/deep/b.md', 'docs/new.md'], []],
      [['docs/a.md', 'docs/new.md'], []],
      [[], []],
      [[], []],
    ],
  );
});

test('names the changed paths from the project root in a subdirectory of the repository', (t) => {
  const repository = makeTempFiles(t, [
    ...FILES.map(({ path, text }) => ({ path: `app/${ path }`, text })),
    { path: 'src/outside.ts', text: 'outside\n' },
  ]);
  const root = join(repository, 'app');
  const workTree = getTreeStamp(root);
  const fences = [
    { text: 'src', paths: ['src'] },
    { text: 'app from the top', paths: ['app'] },
  ];

  writeFileSync(join(root, 'src/c.ts'), 'c changed\n');
  writeFileSync(join(repository, 'src/outside.ts'), 'outside changed\n');

  assert.deepEqual(
    getFenceChanges(fences, { projectRoot: root, workTree, backups: [] }).map(getPaths),
    [[['src/c.ts'], []], [[], []]],
  );
});

test('names the backups under a fence inside the project, a file git ignores included', (t) => {
  const root = makeTempFiles(t, FILES);
  const workTree = getTreeStamp(root);
  const outside = join(root, '..', 'elsewhere', 'src', 'x.ts');
  const fences = [
    { text: 'logs', paths: ['*.log'] },
    { text: 'src', paths: ['src'] },
    { text: 'dot names', paths: ['..env'] },
    // Matches the outside backup's path relative to the root, were it kept.
    { text: 'outside', paths: [relative(root, outside)] },
  ];
  const backups = [join(root, 'build.log'), join(root, 'build.log'), outside, join(root, '..env')];

  writeFileSync(join(root, 'build.log'), 'ignored\n');

  assert.deepEqual(
    getFenceChanges(fences, { projectRoot: root, workTree, backups }).map(getPaths),
    [[[], ['build.log']], [[], []], [[], ['..env']], [[], []]],
  );
});

test('names the state root\'s paths under a fence by absolute path, against its stamp', (t) => {
  const state = makeTempFiles(t, FILES);
  const prefix = 'refs/yapus/afk/run/';

  runGit(['add', '--all'], state);
  runGit(['commit', '--quiet', '--message', 'start'], state);

  const root = join(makeTempDir(t), 'work');

  runGit(['worktree', 'add', '--quiet', '-b', 'work', root], state);
  // Left by the person before the run, so in the stamp.
  writeFileSync(join(state, 'docs/deep/b.md'), 'b before the run\n');
  runGit(['update-ref', `${ prefix }${ STATE_TREE }`, getTreeStamp(state)], state);

  const workTree = getTreeStamp(root);
  const fences = [{ text: 'docs', paths: ['docs'] }, { text: 'src', paths: ['src'] }];
  const backups = [
    join(state, 'src/c.ts'), join(root, 'src/c.ts'), join(makeTempDir(t), 'src/x.ts'),
  ];

  writeFileSync(join(state, 'docs/a.md'), 'a committed\n');
  runGit(['commit', '--quiet', '--message', 'docs', 'docs/a.md'], state);
  writeFileSync(join(state, 'docs/new.md'), 'new\n');
  writeFileSync(join(root, 'src/c.ts'), 'c changed\n');

  const sources = {
    projectRoot: root, workTree, backups, stateRoot: { root: state, restorePrefix: prefix },
  };

  assert.deepEqual(getFenceChanges(fences, sources).map(getPaths), [
    [[join(state, 'docs/a.md'), join(state, 'docs/new.md')], []],
    [['src/c.ts'], ['src/c.ts', join(state, 'src/c.ts')]],
  ]);
});

test('names the state root\'s changes against its HEAD for a run with no stamp', (t) => {
  const state = makeTempFiles(t, FILES);

  runGit(['add', '--all'], state);
  runGit(['commit', '--quiet', '--message', 'start'], state);

  const root = join(makeTempDir(t), 'work');

  runGit(['worktree', 'add', '--quiet', '-b', 'work', root], state);
  writeFileSync(join(state, 'docs/a.md'), 'a changed\n');

  const sources = {
    projectRoot: root,
    workTree: getTreeStamp(root),
    backups: [],
    stateRoot: { root: state, restorePrefix: 'refs/yapus/afk/run/' },
  };

  assert.deepEqual(
    getFenceChanges([{ text: 'docs', paths: ['docs'] }], sources).map(getPaths),
    [[[join(state, 'docs/a.md')], []]],
  );
});

test('names the paths changed on a named branch in a worktree under that worktree', (t) => {
  const root = makeCommittedFiles(t, FILES);
  const workTree = getTreeStamp(root);
  const base = runGit(['rev-parse', 'HEAD'], root).trim();
  const landing = addWorktree(t, root);
  const place = { kind: 'worktree', path: landing } as const;
  const fences = [{ text: 'docs', paths: ['docs'] }, { text: 'src', paths: ['src'] }];

  writeFileSync(join(landing, 'docs/a.md'), 'a committed\n');
  runGit(['commit', '--quiet', '--message', 'docs', 'docs/a.md'], landing);
  writeFileSync(join(landing, 'docs/new.md'), 'new\n');
  writeFileSync(join(root, 'src/c.ts'), 'c changed\n');

  const sources = {
    projectRoot: root,
    workTree,
    backups: [],
    landing: { kind: 'elsewhere', name: 'landing', place, base },
  } as const;

  assert.deepEqual(getFenceChanges(fences, sources).map(getPaths), [
    [[join(landing, 'docs/a.md'), join(landing, 'docs/new.md')], []],
    [['src/c.ts'], []],
  ]);
});

test('leaves out the state root\'s edits before the handover on the branch it holds', (t) => {
  // Real, as git worktree list gives the branch's place, so its paths show once.
  const state = runGit(['rev-parse', '--show-toplevel'], makeCommittedFiles(t, FILES)).trim();
  const prefix = 'refs/yapus/afk/run/';
  const base = runGit(['rev-parse', 'HEAD'], state).trim();
  const name = runGit(['branch', '--show-current'], state).trim();
  const root = join(makeTempDir(t), 'work');

  runGit(['worktree', 'add', '--quiet', '-b', 'work', root], state);
  // Left by the person before the run, so in the stamp.
  writeFileSync(join(state, 'docs/deep/b.md'), 'b before the run\n');
  runGit(['update-ref', `${ prefix }${ STATE_TREE }`, getTreeStamp(state)], state);
  writeFileSync(join(state, 'docs/a.md'), 'a by the run\n');

  const place = { kind: 'worktree', path: state } as const;
  const sources = {
    projectRoot: root,
    workTree: getTreeStamp(root),
    backups: [],
    stateRoot: { root: state, restorePrefix: prefix },
    landing: { kind: 'elsewhere', name, place, base },
  } as const;

  assert.deepEqual(
    getFenceChanges([{ text: 'docs', paths: ['docs'] }], sources).map(getPaths),
    [[[join(state, 'docs/a.md')], []]],
  );
});

test('names the paths of a named branch in a worktree under the project\'s subdirectory', (t) => {
  const repository = makeCommittedFiles(
    t,
    FILES.map(({ path, text }) => ({ path: `app/${ path }`, text })),
  );
  const root = join(repository, 'app');
  const workTree = getTreeStamp(root);
  const base = runGit(['rev-parse', 'HEAD'], root).trim();
  const landing = addWorktree(t, root);
  const place = { kind: 'worktree', path: landing } as const;

  writeFileSync(join(landing, 'app/docs/a.md'), 'a changed\n');

  const sources = {
    projectRoot: root,
    workTree,
    backups: [],
    landing: { kind: 'elsewhere', name: 'landing', place, base },
  } as const;

  assert.deepEqual(
    getFenceChanges([{ text: 'docs', paths: ['docs'] }], sources).map(getPaths),
    [[[join(landing, 'app/docs/a.md')], []]],
  );
});

test('names the paths changed on a named branch checked out nowhere at its tip', (t) => {
  const root = makeCommittedFiles(t, FILES);
  const workTree = getTreeStamp(root);
  const base = runGit(['rev-parse', 'HEAD'], root).trim();

  commitOnBranch(root, 'docs/a.md');

  const sources = {
    projectRoot: root,
    workTree,
    backups: [],
    landing: { kind: 'elsewhere', name: 'landing', place: { kind: 'none' }, base },
  } as const;

  assert.deepEqual(
    getFenceChanges([{ text: 'docs', paths: ['docs'] }], sources).map(getPaths),
    [[['docs/a.md'], []]],
  );
});

test('names once a path changed in the work root and on a named branch at its tip', (t) => {
  const root = makeCommittedFiles(t, FILES);
  const workTree = getTreeStamp(root);
  const base = runGit(['rev-parse', 'HEAD'], root).trim();

  commitOnBranch(root, 'docs/a.md');
  writeFileSync(join(root, 'docs/a.md'), 'a in the work root\n');

  const sources = {
    projectRoot: root,
    workTree,
    backups: [],
    landing: {
      kind: 'elsewhere', name: 'landing', place: { kind: 'locked', path: '/gone' }, base,
    },
  } as const;

  assert.deepEqual(
    getFenceChanges([{ text: 'docs', paths: ['docs'] }], sources).map(getPaths),
    [[['docs/a.md'], []]],
  );
});

test('checks no fence that names no path', (t) => {
  const root = makeTempFiles(t, FILES);
  const sources = { projectRoot: root, workTree: getTreeStamp(root), backups: [] };

  assert.deepEqual(getFenceChanges([{ text: 'the API', paths: [] }], sources), [
    { kind: 'unchecked', fence: { text: 'the API', paths: [] } },
  ]);
});

test('gives no changes for no fences', (t) => {
  const sources = { projectRoot: makeTempFiles(t, FILES), workTree: 'none', backups: [] };

  assert.deepEqual(getFenceChanges([], sources), []);
});

// A temporary repository whose first commit holds the files.
function makeCommittedFiles(t: TestContext, files: typeof FILES): string {
  const root = makeTempFiles(t, files);

  runGit(['add', '--all'], root);
  runGit(['commit', '--quiet', '--message', 'start'], root);

  return root;
}

// A linked worktree of the repository on the new branch landing at its HEAD.
function addWorktree(t: TestContext, root: string): string {
  const path = join(makeTempDir(t), 'landing');

  runGit(['worktree', 'add', '--quiet', '-b', 'landing', path], root);

  return path;
}

// Opens the branch landing at HEAD and commits a change of the file on it,
// with no checkout.
function commitOnBranch(root: string, path: string): void {
  writeFileSync(join(root, path), 'on the branch\n');
  runGit(['add', path], root);

  const tree = runGit(['write-tree'], root).trim();
  const commit = runGit(['commit-tree', tree, '-p', 'HEAD', '-m', 'landing'], root).trim();

  runGit(['branch', 'landing', commit], root);
  runGit(['checkout', '--quiet', 'HEAD', '--', path], root);
}

// The changed and the backed-up paths of a checked fence.
function getPaths(change: FenceChange): readonly (readonly string[])[] | undefined {
  return change.kind === 'checked' ? [change.changed, change.backedUp] : undefined;
}
