import assert from 'node:assert/strict';
import { mkdirSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { type TestContext, test } from 'node:test';
import type {
  StoredRow,
} from '../../../../../../hooks/claude/shared/afk/record/read-run-rows.ts';
import {
  getBackupsToRestore,
} from '../../../../../../hooks/claude/autonomia/afk/undo/get-backups-to-restore.ts';
import { getGit } from '../../../../../../hooks/shared/afk/restore/get-git.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';
import { type AfkRun, makeAfkRun } from '../../../shared/afk/helpers/make-afk-run.ts';

const UNDO = 'undo_2026-11-30T22-00-00Z';
const COPY_OUTSIDE = 'its copy lies outside the run\'s backups directory';

interface Fixture {
  readonly run: AfkRun;
  // The real paths of the project root and of a directory outside it.
  readonly root: string;
  readonly outside: string;
  readonly rows: readonly StoredRow[];
}

test('takes the guard\'s first copy of each original outside the commit', (t) => {
  const { run, root, outside, rows } = makeFixture(t);
  const backups = join(run.state.runDirectory, 'backups');

  assert.deepEqual(
    getBackupsToRestore(getGit(run.projectRoot), {
      projectRoot: run.projectRoot,
      runDirectory: run.state.runDirectory,
      rows,
      from: undefined,
      commit: 'HEAD',
    }),
    {
      backups: [
        { original: join(outside, 'outside.txt'), copy: join(backups, '1', 'outside.txt') },
        { original: join(root, 'cache.log'), copy: join(backups, '3', 'cache.log') },
        { original: join(outside, 'bin'), copy: join(backups, '5', 'bin') },
        { original: join(outside, 'absolute'), copy: join(backups, '7', 'abs') },
      ],
      lost: [],
      skipped: [
        { original: join(outside, 'planted.txt'), reason: COPY_OUTSIDE },
        { original: join(outside, 'linked.txt'), reason: COPY_OUTSIDE },
        { original: 'relative.txt', reason: 'its recorded path is not absolute' },
        { original: join(outside, 'gone.txt'), reason: 'its copy is gone' },
        { original: join(outside, 'folder'), reason: 'its copy is neither a file nor a link' },
      ],
    },
  );
});

test('takes the copies of the undo it names and the absent files a row names', (t) => {
  const { run, root, outside, rows } = makeFixture(t);

  assert.deepEqual(
    getBackupsToRestore(getGit(run.projectRoot), {
      projectRoot: run.projectRoot,
      runDirectory: run.state.runDirectory,
      rows,
      from: {
        backups: UNDO,
        absent: [
          join(outside, 'gone.txt'),
          join(outside, 'unnamed.txt'),
          join(root, 'tracked.md'),
        ],
      },
      commit: 'HEAD',
    }),
    {
      backups: [
        {
          original: join(outside, 'outside.txt'),
          copy: join(run.state.runDirectory, 'backups', UNDO, 'outside.txt'),
        },
        { original: join(outside, 'gone.txt'), copy: undefined },
      ],
      lost: [],
      skipped: [{
        original: join(outside, 'unnamed.txt'),
        reason: 'it is to be removed, and no backup row of this run names it',
      }],
    },
  );
});

test('leaves out a file the commit holds outside a project root below the top', (t) => {
  const { run, root, outside, rows } = makeFixture(t);
  const projectRoot = join(run.projectRoot, 'sub');

  assert.deepEqual(
    getBackupsToRestore(getGit(projectRoot), {
      projectRoot,
      runDirectory: run.state.runDirectory,
      rows,
      from: undefined,
      commit: 'HEAD',
    }).backups.map(({ original }) => original),
    [
      join(outside, 'outside.txt'),
      join(root, 'cache.log'),
      join(outside, 'bin'),
      join(outside, 'absolute'),
    ],
  );
});

test('takes every copy as outside when backups/ is itself a link', (t) => {
  const run = makeAfkRun(t);
  const elsewhere = realpathSync(makeTempDir(t));
  const original = join(realpathSync(makeTempDir(t)), 'file.txt');

  writeFileSync(join(elsewhere, 'file.txt'), 'planted\n');
  symlinkSync(elsewhere, join(run.state.runDirectory, 'backups'));

  assert.deepEqual(
    getBackupsToRestore(getGit(run.projectRoot), {
      projectRoot: run.projectRoot,
      runDirectory: run.state.runDirectory,
      rows: [{
        n: 1,
        kind: 'backup',
        fields: { original, copy: join(run.state.runDirectory, 'backups', 'file.txt') },
      }],
      from: undefined,
      commit: 'HEAD',
    }),
    { backups: [], lost: [], skipped: [{ original, reason: COPY_OUTSIDE }] },
  );
});

// A run whose first commit holds tracked.md, sub/inner.md and an ignore file,
// with cache.log ignored outside it, and backup rows: the outside file twice, a tracked file the
// commit holds, cache.log with a copy path relative to the run directory, a
// row of another kind, the outside file in an undo directory, a copy outside
// backups/, a copy reached through a link in backups/ that leads outside, a
// relative original, a copy that is gone, a relative link copied as a link,
// a directory as a copy, and an absolute link copied as a link whose target
// lies outside backups/.
function makeFixture(t: TestContext): Fixture {
  const run = makeAfkRun(t, {
    files: [
      { path: 'tracked.md', text: 'tracked\n' },
      { path: 'sub/inner.md', text: 'inner\n' },
      { path: '.gitignore', text: '*.log\n' },
    ],
  });
  const root = realpathSync(run.projectRoot);
  const outside = realpathSync(makeTempDir(t));
  const backups = join(run.state.runDirectory, 'backups');
  const copies = [
    join(backups, '1', 'outside.txt'),
    join(backups, '2', 'outside.txt'),
    join(backups, '4'),
    join(backups, '3', 'cache.log'),
    join(backups, UNDO, 'outside.txt'),
    join(outside, 'planted.copy'),
    join(outside, 'x'),
  ];

  writeFileSync(join(run.projectRoot, 'cache.log'), 'log\n');

  for (const copy of copies) {
    mkdirSync(dirname(copy), { recursive: true });
    writeFileSync(copy, 'copy\n');
  }

  symlinkSync(outside, join(backups, 'link'));
  mkdirSync(join(backups, '5'));
  // A link the guard copied as a link, relative, to another copy.
  symlinkSync(join('..', '1', 'outside.txt'), join(backups, '5', 'bin'));
  mkdirSync(join(backups, '6'));
  mkdirSync(join(backups, '7'));
  // A link the guard copied as a link, absolute, to a file outside backups/.
  symlinkSync(join(outside, 'planted.copy'), join(backups, '7', 'abs'));

  const fields = [
    { kind: 'backup', original: join(outside, 'outside.txt'), copy: copies[0] },
    { kind: 'backup', original: join(outside, 'outside.txt'), copy: copies[1] },
    { kind: 'backup', original: join(root, 'tracked.md'), copy: copies[2] },
    { kind: 'backup', original: join(root, 'cache.log'), copy: 'backups/3/cache.log' },
    { kind: 'skip', original: join(outside, 'skipped.txt'), copy: copies[2] },
    { kind: 'backup', original: join(outside, 'outside.txt'), copy: copies[4] },
    { kind: 'backup', original: join(outside, 'planted.txt'), copy: copies[5] },
    { kind: 'backup', original: join(outside, 'linked.txt'), copy: join(backups, 'link', 'x') },
    { kind: 'backup', original: 'relative.txt', copy: copies[0] },
    { kind: 'backup', original: join(outside, 'gone.txt'), copy: join(backups, '9', 'gone') },
    { kind: 'backup', original: join(outside, 'bin'), copy: join(backups, '5', 'bin') },
    { kind: 'backup', original: join(outside, 'folder'), copy: join(backups, '6') },
    { kind: 'backup', original: join(outside, 'absolute'), copy: join(backups, '7', 'abs') },
  ];

  return {
    run,
    root,
    outside,
    rows: fields.map((row, index) => ({ n: index + 1, kind: row.kind, fields: row })),
  };
}
