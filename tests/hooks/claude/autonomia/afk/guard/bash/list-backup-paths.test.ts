import assert from 'node:assert/strict';
import { mkdirSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import {
  getInsidePath,
  listBackupPaths,
  listGitCleanPaths,
} from '../../../../../../../hooks/claude/autonomia/afk/guard/bash/list-backup-paths.ts';
import { makeTempDir } from '../../../../../../helpers/make-temp-dir.ts';
import { getGitEnv } from '../../../../../../helpers/run-git.ts';
import { makeAfkRun } from '../../../../shared/afk/helpers/make-afk-run.ts';

interface Fixture {
  readonly root: string;
  readonly outside: string;
  readonly place: { readonly projectRoot: string; readonly env: NodeJS.ProcessEnv };
}

// A run's repository holding tracked files, untracked ones and an ignored
// one, and a directory outside it with a file and a link.
function makeFixture(t: TestContext): Fixture {
  const run = makeAfkRun(t, {
    files: [
      { path: 'tracked.txt', text: 't\n' },
      { path: 'dir/tracked.txt', text: 't\n' },
      { path: '.gitignore', text: '*.log\n' },
    ],
  });
  const root = realpathSync(run.projectRoot);
  const outside = realpathSync(makeTempDir(t));

  writeFileSync(join(root, 'untracked.txt'), 'u\n');
  writeFileSync(join(root, 'dir', 'untracked.txt'), 'u\n');
  writeFileSync(join(root, 'dir', 'ignored.log'), 'i\n');
  mkdirSync(join(outside, 'sub'));
  writeFileSync(join(outside, 'sub', 'a.txt'), 'a\n');
  symlinkSync(join(outside, 'sub'), join(outside, 'link'));

  return { root, outside, place: { projectRoot: root, env: getGitEnv(process.env) } };
}

test('lists a file outside the project or untracked, and no tracked or missing one', (t) => {
  const { root, outside, place } = makeFixture(t);

  assert.deepEqual([
    listBackupPaths(join(root, 'tracked.txt'), place),
    listBackupPaths(join(root, 'untracked.txt'), place),
    listBackupPaths(join(root, 'dir', 'ignored.log'), place),
    listBackupPaths(join(root, 'missing.txt'), place),
    listBackupPaths(join(outside, 'sub', 'a.txt'), place),
    listBackupPaths(join(outside, 'link'), place),
    listBackupPaths('/dev/null', place),
  ], [
    [],
    [join(root, 'untracked.txt')],
    [join(root, 'dir', 'ignored.log')],
    [],
    [join(outside, 'sub', 'a.txt')],
    [join(outside, 'link')],
    [],
  ]);
});

test('lists the files under the project\'s .git as outside the project', (t) => {
  const { root, place } = makeFixture(t);

  writeFileSync(join(root, '.git', 'index.lock'), '');

  assert.deepEqual([
    listBackupPaths(join(root, '.git', 'index.lock'), place),
    listBackupPaths(join(root, '.git', 'objects'), place).length > 0,
  ], [[join(root, '.git', 'index.lock')], true]);
});

test('lists the untracked files under a directory of the project, ignored ones included', (t) => {
  const { root, place } = makeFixture(t);

  assert.deepEqual([...listBackupPaths(join(root, 'dir'), place)].sort(), [
    join(root, 'dir', 'ignored.log'),
    join(root, 'dir', 'untracked.txt'),
  ]);
});

test('lists every file under a directory outside the project, links not followed', (t) => {
  const { outside, place } = makeFixture(t);

  assert.deepEqual([...listBackupPaths(outside, place)].sort(), [
    join(outside, 'link'),
    join(outside, 'sub', 'a.txt'),
  ]);
});

test('lists what git clean -n lists with the same options, directories as their files', (t) => {
  const { root, place } = makeFixture(t);

  mkdirSync(join(root, 'new'));
  writeFileSync(join(root, 'new', 'b.txt'), 'b\n');

  assert.deepEqual([
    [...listGitCleanPaths({ lead: [], args: ['-fd'] }, root, place)].sort(),
    [...listGitCleanPaths({ lead: [], args: ['-f'] }, join(root, 'dir'), place)].sort(),
    [...listGitCleanPaths({ lead: ['-C', 'dir'], args: ['-fx'] }, root, place)].sort(),
    listGitCleanPaths({ lead: [], args: ['--no-such-option'] }, root, place),
    [...listGitCleanPaths({ lead: [], args: ['-f'] }, root, {
      ...place,
      env: { ...place.env, LC_ALL: 'tr_TR.UTF-8', LANGUAGE: 'tr', LANG: 'tr_TR.UTF-8' },
    })].sort(),
  ], [
    [join(root, 'dir', 'untracked.txt'), join(root, 'new', 'b.txt'), join(root, 'untracked.txt')],
    [join(root, 'dir', 'untracked.txt')],
    [join(root, 'dir', 'ignored.log'), join(root, 'dir', 'untracked.txt')],
    [],
    [join(root, 'dir', 'untracked.txt'), join(root, 'untracked.txt')],
  ]);
});

test('tells the path inside the project root, or undefined outside it', () => {
  assert.deepEqual([
    getInsidePath('/p/a/b', '/p'),
    getInsidePath('/p', '/p'),
    getInsidePath('/p/..x', '/p'),
    getInsidePath('/q', '/p'),
    getInsidePath('/', '/p'),
  ], ['a/b', '.', '..x', undefined, undefined]);
});
