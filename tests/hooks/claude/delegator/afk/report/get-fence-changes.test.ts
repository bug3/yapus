import assert from 'node:assert/strict';
import { rmSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { test } from 'node:test';
import {
  getFenceChanges,
} from '../../../../../../hooks/claude/delegator/afk/report/get-fence-changes.ts';
import {
  getTreeStamp,
} from '../../../../../../hooks/claude/delegator/afk/state/get-tree-stamp.ts';
import { makeTempFiles } from '../../../../../helpers/make-temp-repo.ts';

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

// The changed and the backed-up paths of a checked fence.
function getPaths(change: FenceChange): readonly (readonly string[])[] | undefined {
  return change.kind === 'checked' ? [change.changed, change.backedUp] : undefined;
}
