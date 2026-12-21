import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  afkPlaces,
  holdMarker,
  programEnv,
} from '../../../hooks/codex/autonomia/afk/afk-places.ts';
import {
  clearStaleMarker,
  markRepository,
  type RepositoryOwner,
  unmarkRepository,
} from '../../../hooks/codex/autonomia/afk/mark-repository.ts';
import { activeRun } from '../../../hooks/shared/afk/active-run.ts';
import { codexStateRoot } from '../../../hooks/shared/store/layout/machine-store.ts';
import {
  getRunStateDirectory,
} from '../../../hooks/claude/autonomia/afk/state/get-run-state-directory.ts';
import { writeRunState } from '../../../hooks/claude/autonomia/afk/state/write-run-state.ts';
import { getRunState } from '../../hooks/claude/shared/afk/helpers/make-afk-run.ts';
import { makeTempDir } from '../../helpers/make-temp-dir.ts';
import { makeTempRepo } from '../../helpers/make-temp-repo.ts';
import { runGit } from '../../helpers/run-git.ts';

const STARTED_AT = '2026-12-20T08:00:00.000Z';
// Before and after the 12-hour deadline of a run started at STARTED_AT.
const DURING = '2026-12-20T09:00:00.000Z';
const AFTER = '2026-12-21T09:00:00.000Z';
const DEADLINE = '2026-12-20T20:00:00.000Z';
const REPOSITORY_MARKER = 'yapus-codex-afk';

function codexEnv(home: string): NodeJS.ProcessEnv {
  return { PATH: process.env.PATH, HOME: home };
}

// Writes the session's run state in the state directory: started at the ISO
// time, with the values given.
function writeRun(
  stateDir: string,
  session: string,
  values: { readonly startedAt?: string; readonly endedAt?: string } = {},
): void {
  const { startedAt = STARTED_AT, endedAt } = values;

  writeRunState(stateDir, session, {
    ...getRunState(join(stateDir, 'project'), session, startedAt),
    ...endedAt === undefined ? {} : { endedAt, endReason: 'off' },
  });
}

function ownerOf(root: string, session: string, deadline = DEADLINE): RepositoryOwner {
  return { id: '2026-12-20T08-00-00Z', root, session, deadline };
}

test('places the state directory and its marker at Codex\'s state root', (t) => {
  const env = codexEnv(makeTempDir(t));
  const stateDir = codexStateRoot(env);

  assert.deepEqual(afkPlaces(env), { stateDir, marker: join(stateDir, 'afk-active') });
});

test('gives a program the state directory as its plugin data and the initial project', (t) => {
  const env = { ...codexEnv(makeTempDir(t)), CLAUDE_PLUGIN_DATA: '/codex/plugin-data' };

  assert.deepEqual(programEnv(env, '/project'), {
    ...env, CLAUDE_PLUGIN_DATA: codexStateRoot(env), CLAUDE_PROJECT_DIR: '/project',
  });
});

test('writes the marker Claude Code\'s programs find the state directory by', (t) => {
  const env = codexEnv(makeTempDir(t));
  const places = afkPlaces(env);
  const release = holdMarker(places, DURING);

  assert.equal(readFileSync(places.marker, 'utf8'), `${ places.stateDir }\n`);
  assert.deepEqual(
    getRunStateDirectory(programEnv(env, '/project').CLAUDE_PLUGIN_DATA, env),
    { kind: 'resolved', path: places.stateDir },
  );

  release();

  assert.equal(existsSync(places.marker), false);
});

test('keeps a marker that stood before it was held', (t) => {
  const places = afkPlaces(codexEnv(makeTempDir(t)));

  holdMarker(places, DURING);
  holdMarker(places, DURING)();

  assert.equal(readFileSync(places.marker, 'utf8'), `${ places.stateDir }\n`);
});

test('keeps the marker it wrote while a run started meanwhile is active', (t) => {
  const places = afkPlaces(codexEnv(makeTempDir(t)));
  const release = holdMarker(places, DURING);

  writeRun(places.stateDir, 'session-1');
  release();

  assert.equal(existsSync(places.marker), true);
});

test('keeps the marker while one of two sessions\' runs is active after the other ends', (t) => {
  const places = afkPlaces(codexEnv(makeTempDir(t)));
  const release = holdMarker(places, DURING);

  writeRun(places.stateDir, 'session-1');
  writeRun(places.stateDir, 'session-2', { endedAt: DURING });
  release();

  assert.equal(existsSync(places.marker), true);
});

test('takes back the marker it wrote once every run has ended or passed its deadline', (t) => {
  const places = afkPlaces(codexEnv(makeTempDir(t)));
  const release = holdMarker(places, AFTER);

  writeRun(places.stateDir, 'session-1');
  writeRun(places.stateDir, 'session-2', { endedAt: DURING });
  release();

  assert.equal(existsSync(places.marker), false);
});

test('waits for the lock Claude Code\'s programs hold on the marker', (t) => {
  const places = afkPlaces(codexEnv(makeTempDir(t)));
  const lock = `${ places.marker }.lock`;

  holdMarker(places, DURING)();
  writeFileSync(lock, '');

  const wait = t.mock.method(Atomics, 'wait', () => {
    assert.equal(existsSync(places.marker), false);
    rmSync(lock);
  }, { times: 1 });

  holdMarker(places, DURING);

  assert.equal(wait.mock.callCount(), 1);
  assert.equal(existsSync(places.marker), true);
});

test('waits for the lock at a release and leaves the marker to a run started under it', (t) => {
  const { stateDir, marker } = afkPlaces(codexEnv(makeTempDir(t)));
  const lock = `${ marker }.lock`;
  const release = holdMarker({ stateDir, marker }, DURING);

  // A start as Claude Code's: its state is written while it holds the lock.
  writeFileSync(lock, '');

  const wait = t.mock.method(Atomics, 'wait', () => {
    writeRun(stateDir, 'session-1');
    rmSync(lock);
  }, { times: 1 });

  release();

  assert.equal(wait.mock.callCount(), 1);
  assert.equal(readFileSync(marker, 'utf8'), `${ stateDir }\n`);
});

test('marks the git common dir with the run\'s owner, which Claude Code\'s check reads', (t) => {
  const repo = makeTempRepo(t);
  const env = codexEnv(makeTempDir(t));
  const owner = ownerOf(repo, 'session-1');

  markRepository(repo, env, owner);

  assert.deepEqual(
    JSON.parse(readFileSync(join(repo, '.git', REPOSITORY_MARKER), 'utf8')), owner,
  );
  assert.equal(activeRun(repo, env), true);

  unmarkRepository(repo, env, ownerOf(repo, 'session-1'));

  assert.equal(activeRun(repo, env), false);
});

test('marks the common dir from a linked worktree', (t) => {
  const repo = makeTempRepo(t);
  const linked = join(makeTempDir(t), 'linked');
  const env = codexEnv(makeTempDir(t));

  runGit(['commit', '--allow-empty', '-qm', 'first'], repo);
  runGit(['worktree', 'add', '-qb', 'feat/other', linked], repo);
  markRepository(linked, env, ownerOf(linked, 'session-1'));

  assert.equal(existsSync(join(repo, '.git', REPOSITORY_MARKER)), true);
  assert.equal(activeRun(repo, env), true);
});

test('clears a marker whose session has ended, holds no run, or names no owner', (t) => {
  const repo = makeTempRepo(t);
  const env = codexEnv(makeTempDir(t));
  const { stateDir } = afkPlaces(env);
  const marker = join(repo, '.git', REPOSITORY_MARKER);

  writeRun(stateDir, 'session-1', { endedAt: DURING });

  for (const session of ['session-1', 'session-2']) {
    markRepository(repo, env, ownerOf(repo, session));
    clearStaleMarker(repo, env, DURING);

    assert.equal(existsSync(marker), false, session);
  }

  writeFileSync(marker, '');
  clearStaleMarker(repo, env, DURING);

  assert.equal(existsSync(marker), false);
});

test('clears a marker whose session\'s active run is another run', (t) => {
  const repo = makeTempRepo(t);
  const env = codexEnv(makeTempDir(t));
  const { stateDir } = afkPlaces(env);

  writeRun(stateDir, 'session-1');
  markRepository(repo, env, { ...ownerOf(repo, 'session-1'), id: '2026-12-19T08-00-00Z' });
  clearStaleMarker(repo, env, DURING);

  assert.equal(existsSync(join(repo, '.git', REPOSITORY_MARKER)), false);
});

test('clears a marker past its deadline and keeps one whose run is active', (t) => {
  const repo = makeTempRepo(t);
  const env = codexEnv(makeTempDir(t));
  const { stateDir } = afkPlaces(env);
  const marker = join(repo, '.git', REPOSITORY_MARKER);

  writeRun(stateDir, 'session-1');
  markRepository(repo, env, ownerOf(repo, 'session-1'));
  clearStaleMarker(repo, env, DURING);

  assert.equal(existsSync(marker), true);

  clearStaleMarker(repo, env, AFTER);

  assert.equal(existsSync(marker), false);
});

test('does nothing outside a repository or where no marker stands', (t) => {
  const folder = makeTempDir(t);
  const repo = makeTempRepo(t);
  const env = codexEnv(makeTempDir(t));

  // Stop Git discovery here even when the fixture lives inside the checkout.
  writeFileSync(join(folder, '.git'), 'gitdir: missing\n');
  markRepository(folder, env, ownerOf(folder, 'session-1'));
  unmarkRepository(folder, env, ownerOf(folder, 'session-1'));
  clearStaleMarker(folder, env, DURING);
  clearStaleMarker(repo, env, DURING);
  unmarkRepository(repo, env, ownerOf(repo, 'session-1'));

  assert.equal(existsSync(join(folder, REPOSITORY_MARKER)), false);
  assert.equal(existsSync(join(repo, '.git', REPOSITORY_MARKER)), false);
});

test('keeps a live repository marker across Codex profiles', (t) => {
  const repo = makeTempRepo(t);
  const env = codexEnv(makeTempDir(t));

  writeRun(codexStateRoot(env), 'session-1');
  markRepository(repo, env, ownerOf(repo, 'session-1'));
  clearStaleMarker(repo, { ...env, CODEX_HOME: makeTempDir(t) }, DURING);

  assert.equal(activeRun(repo, env), true);
});

test('keeps the marker when its owner state cannot be read', (t) => {
  const repo = makeTempRepo(t);
  const env = codexEnv(makeTempDir(t));
  const state = codexStateRoot(env);

  writeRun(state, 'session-1');
  markRepository(repo, env, ownerOf(repo, 'session-1'));
  writeFileSync(join(state, 'sessions/session-1/autonomia/afk.json'), '{');
  clearStaleMarker(repo, env, DURING);

  assert.equal(activeRun(repo, env), true);
});

test('neither replaces nor removes another run of the same session', (t) => {
  const repo = makeTempRepo(t);
  const env = codexEnv(makeTempDir(t));
  const successor = ownerOf(repo, 'session-1');
  const earlier = { ...successor, id: '2026-12-19T08-00-00Z' };

  markRepository(repo, env, successor);
  markRepository(repo, env, earlier);
  unmarkRepository(repo, env, earlier);

  assert.deepEqual(JSON.parse(readFileSync(join(repo, '.git', REPOSITORY_MARKER), 'utf8')),
    successor);
});
