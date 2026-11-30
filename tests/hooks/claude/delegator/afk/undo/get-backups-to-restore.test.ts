import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import type {
  StoredRow,
} from '../../../../../../hooks/claude/delegator/afk/record/read-run-rows.ts';
import {
  getBackupsToRestore,
} from '../../../../../../hooks/claude/delegator/afk/undo/get-backups-to-restore.ts';
import { getGit } from '../../../../../../hooks/claude/delegator/afk/undo/get-git.ts';
import { type AfkRun, makeAfkRun } from '../helpers/make-afk-run.ts';

const OUTSIDE = '/elsewhere/outside.txt';
const UNDO = 'undo_2026-11-30T22-00-00Z';
const ABSENT = '/elsewhere/new.txt';

test('takes the guard\'s first copy of each original outside the commit', (t) => {
  const run = makeRun(t);
  const backups = join(run.state.runDirectory, 'backups');

  assert.deepEqual(
    getBackupsToRestore(getGit(run.projectRoot), {
      projectRoot: run.projectRoot,
      runDirectory: run.state.runDirectory,
      rows: makeRows(run),
      from: undefined,
      commit: 'HEAD',
    }),
    [
      { original: OUTSIDE, copy: join(backups, '1', OUTSIDE) },
      { original: join(run.projectRoot, 'cache.log'), copy: join(backups, '3', 'cache.log') },
    ],
  );
});

test('takes the copies of the undo it names and the files it found absent', (t) => {
  const run = makeRun(t);

  assert.deepEqual(
    getBackupsToRestore(getGit(run.projectRoot), {
      projectRoot: run.projectRoot,
      runDirectory: run.state.runDirectory,
      rows: makeRows(run),
      from: { backups: UNDO, absent: [ABSENT, join(run.projectRoot, 'tracked.md')] },
      commit: 'HEAD',
    }),
    [
      { original: OUTSIDE, copy: join(run.state.runDirectory, 'backups', UNDO, OUTSIDE) },
      { original: ABSENT, copy: undefined },
    ],
  );
});

test('leaves out a file the commit holds outside a project root below the top', (t) => {
  const run = makeRun(t);
  const projectRoot = join(run.projectRoot, 'sub');

  assert.deepEqual(
    getBackupsToRestore(getGit(projectRoot), {
      projectRoot,
      runDirectory: run.state.runDirectory,
      rows: makeRows(run),
      from: undefined,
      commit: 'HEAD',
    }).map(({ original }) => original),
    [OUTSIDE, join(run.projectRoot, 'cache.log')],
  );
});

// A run whose first commit holds tracked.md and sub/inner.md, with cache.log
// outside it.
function makeRun(t: TestContext): AfkRun {
  const run = makeAfkRun(t, {
    files: [{ path: 'tracked.md', text: 'tracked\n' }, { path: 'sub/inner.md', text: 'inner\n' }],
  });

  writeFileSync(join(run.projectRoot, 'cache.log'), 'log\n');

  return run;
}

// Backup rows: the outside file twice, a tracked file the commit holds, the
// ignored file with a copy path relative to the run directory, a row of
// another kind, and the outside file in an undo directory.
function makeRows(run: AfkRun): readonly StoredRow[] {
  const backups = join(run.state.runDirectory, 'backups');
  const rows = [
    { kind: 'backup', original: OUTSIDE, copy: join(backups, '1', OUTSIDE) },
    { kind: 'backup', original: OUTSIDE, copy: join(backups, '2', OUTSIDE) },
    { kind: 'backup', original: join(run.projectRoot, 'tracked.md'), copy: join(backups, '4') },
    { kind: 'backup', original: join(run.projectRoot, 'cache.log'), copy: 'backups/3/cache.log' },
    { kind: 'skip', original: '/elsewhere/skipped.txt', copy: join(backups, '5') },
    { kind: 'backup', original: OUTSIDE, copy: join(backups, UNDO, OUTSIDE) },
  ];

  return rows.map((fields, index) => ({ n: index + 1, kind: fields.kind, fields }));
}
