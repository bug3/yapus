import assert from 'node:assert/strict';
import { mkdirSync, renameSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import {
  getRunConflict,
} from '../../../../../../hooks/claude/autonomia/afk/command/get-run-conflict.ts';
import {
  getRunStatePath,
} from '../../../../../../hooks/claude/shared/afk/state/get-run-state-path.ts';
import {
  writeRunState,
} from '../../../../../../hooks/claude/autonomia/afk/state/write-run-state.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';
import { makeTempRepo } from '../../../../../helpers/make-temp-repo.ts';
import { runGit } from '../../../../../helpers/run-git.ts';
import { getRunState } from '../../../shared/afk/helpers/make-afk-run.ts';

const ROOT = '/work/app';
// The time of the start, before the deadline of a run started at STARTED_AT
// and past that of one started a month earlier.
const NOW = '2026-11-30T12:00:00.000Z';
const STARTED_AT = '2026-11-30T11:23:04.539Z';
const LONG_AGO = '2026-11-01T11:23:04.539Z';
const ENDED = { endedAt: '2026-11-30T12:00:00.000Z', endReason: 'finished' } as const;

test('passes a data dir with no run', (t) => {
  assert.equal(getConflict(makeTempDir(t), ROOT), undefined);
});

test('refuses a start in a session whose run is active', (t) => {
  const dataDir = makeTempDir(t);

  writeRunState(dataDir, 's1', getRunState('/work/other', 's1', STARTED_AT));

  assert.equal(
    getConflict(dataDir, ROOT),
    'this session has an active /afk run; type /afk off to end it before a new one',
  );
});

test('passes a session whose run has ended', (t) => {
  const dataDir = makeTempDir(t);

  writeRunState(dataDir, 's1', { ...getRunState(ROOT, 's1', STARTED_AT), ...ENDED });

  assert.equal(getConflict(dataDir, ROOT), undefined);
});

test('refuses a start in a project another session\'s active run names', (t) => {
  const dataDir = makeTempDir(t);

  writeRunState(dataDir, 's2', getRunState(ROOT, 's2', STARTED_AT));

  assert.equal(
    getConflict(dataDir, ROOT),
    'the /afk run of session s2 is active in this repository; type /afk off in that '
      + 'session first, since two runs would share one restore point',
  );
});

test('refuses a start in a session whose run is past its deadline', (t) => {
  const dataDir = makeTempDir(t);

  writeRunState(dataDir, 's1', getRunState(ROOT, 's1', LONG_AGO));

  assert.equal(
    getConflict(dataDir, ROOT),
    'this session has an active /afk run; type /afk off to end it before a new one',
  );
});

test('passes another session\'s run of this project past its deadline', (t) => {
  const dataDir = makeTempDir(t);

  writeRunState(dataDir, 's2', getRunState(ROOT, 's2', LONG_AGO));

  assert.equal(getConflict(dataDir, ROOT), undefined);
});

test('passes another session\'s active run in another project and an ended one here', (t) => {
  const dataDir = makeTempDir(t);

  writeRunState(dataDir, 's2', getRunState('/work/other', 's2', STARTED_AT));
  writeRunState(dataDir, 's3', { ...getRunState(ROOT, 's3', STARTED_AT), ...ENDED });

  assert.equal(getConflict(dataDir, ROOT), undefined);
});

test('refuses a start in a session whose run state cannot be read', (t) => {
  const dataDir = makeTempDir(t);
  const path = getRunStatePath(dataDir, 's1');

  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, '{');

  assert.equal(
    getConflict(dataDir, ROOT),
    `${ path } is not an afk run state; remove it, then type /afk again`,
  );
});

test('passes beside the session settings and another session\'s unreadable state', (t) => {
  const dataDir = makeTempDir(t);
  const path = getRunStatePath(dataDir, 's2');

  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, '{');
  writeFileSync(`${ dirname(path) }/s2_launch-limit`, '200\n');

  assert.equal(getConflict(dataDir, ROOT), undefined);
});

test('passes beside a run state named with a second underscore or with no id', (t) => {
  const dataDir = makeTempDir(t);
  const sessions = dirname(getRunStatePath(dataDir, 's2'));

  writeRunState(dataDir, 's2', getRunState(ROOT, 's2', STARTED_AT));
  renameSync(getRunStatePath(dataDir, 's2'), join(sessions, 's2_x_afk.json'));
  writeRunState(dataDir, 's3', getRunState(ROOT, 's3', STARTED_AT));
  renameSync(getRunStatePath(dataDir, 's3'), join(sessions, '_afk.json'));

  assert.equal(getConflict(dataDir, ROOT), undefined);
});

test('refuses a start in a subdirectory of the repository another run names', (t) => {
  const dataDir = makeTempDir(t);
  const root = makeTempRepo(t);
  const subdirectory = join(root, 'app');

  mkdirSync(subdirectory);
  writeRunState(dataDir, 's2', getRunState(root, 's2', STARTED_AT));

  assert.match(
    getConflict(dataDir, subdirectory) ?? '',
    /^the \/afk run of session s2 is active in this repository; /u,
  );
});

test('refuses a start through a link to the repository another run names', (t) => {
  const dataDir = makeTempDir(t);
  const root = makeTempRepo(t);
  const link = join(makeTempDir(t), 'link');

  symlinkSync(root, link);
  writeRunState(dataDir, 's2', getRunState(root, 's2', STARTED_AT));

  assert.match(
    getConflict(dataDir, link) ?? '',
    /^the \/afk run of session s2 is active in this repository; /u,
  );
});

test('refuses a start in a linked work tree of the repository another run names', (t) => {
  const dataDir = makeTempDir(t);
  const root = makeTempRepo(t);
  const linked = join(makeTempDir(t), 'linked');

  runGit(['commit', '--quiet', '--allow-empty', '--message', 'start'], root);
  runGit(['worktree', 'add', '--quiet', linked], root);
  writeRunState(dataDir, 's2', getRunState(root, 's2', STARTED_AT));

  assert.match(
    getConflict(dataDir, linked) ?? '',
    /^the \/afk run of session s2 is active in this repository; /u,
  );
});

test('passes another session\'s active run in another repository', (t) => {
  const dataDir = makeTempDir(t);

  writeRunState(dataDir, 's2', getRunState(makeTempRepo(t), 's2', STARTED_AT));

  assert.equal(getConflict(dataDir, makeTempRepo(t)), undefined);
});

test('refuses a start in the main checkout while a run works in its linked worktree', (t) => {
  const dataDir = makeTempDir(t);
  const root = makeTempRepo(t);
  const linked = join(makeTempDir(t), 'linked');

  runGit(['commit', '--quiet', '--allow-empty', '--message', 'start'], root);
  runGit(['worktree', 'add', '--quiet', linked], root);
  writeRunState(dataDir, 's2', {
    ...getRunState(makeTempDir(t), 's2', STARTED_AT),
    workRoot: linked,
  });

  assert.match(
    getConflict(dataDir, root) ?? '',
    /^the \/afk run of session s2 is active in this repository; /u,
  );
});

test('refuses a start in a linked worktree while a run works in the main checkout', (t) => {
  const dataDir = makeTempDir(t);
  const root = makeTempRepo(t);
  const linked = join(makeTempDir(t), 'linked');

  runGit(['commit', '--quiet', '--allow-empty', '--message', 'start'], root);
  runGit(['worktree', 'add', '--quiet', linked], root);
  writeRunState(dataDir, 's2', {
    ...getRunState(makeTempDir(t), 's2', STARTED_AT),
    workRoot: root,
  });

  assert.match(
    getConflict(dataDir, linked) ?? '',
    /^the \/afk run of session s2 is active in this repository; /u,
  );
});

function getConflict(dataDir: string, projectRoot: string): string | undefined {
  return getRunConflict(
    { dataDir, sessionId: 's1' },
    projectRoot,
    { env: process.env, time: NOW },
  );
}
