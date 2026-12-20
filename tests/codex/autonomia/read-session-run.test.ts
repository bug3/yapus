import assert from 'node:assert/strict';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  prepareRun, readSessionRun,
} from '../../../hooks/codex/autonomia/afk/read-session-run.ts';
import {
  readRunState,
  type RunState,
} from '../../../hooks/claude/shared/afk/state/read-run-state.ts';
import {
  writeRunState,
} from '../../../hooks/claude/autonomia/afk/state/write-run-state.ts';
import { getRunState } from '../../hooks/claude/shared/afk/helpers/make-afk-run.ts';
import { makeTempDir } from '../../helpers/make-temp-dir.ts';

const SESSION = 'session-1';
const STARTED_AT = '2026-12-20T08:00:00.000Z';

// The state Claude Code's start writes for SESSION's run in the project.
function stateIn(projectRoot: string): RunState {
  return getRunState(projectRoot, SESSION, STARTED_AT);
}

function writeStateText(stateDir: string, text: string): string {
  const directory = join(stateDir, 'sessions', SESSION, 'autonomia');
  const path = join(directory, 'afk.json');

  mkdirSync(directory, { recursive: true });
  writeFileSync(path, text);

  return path;
}

test('rereads the end written by off while preparation waits for the session lock', (t) => {
  const stateDir = makeTempDir(t);
  const state = stateIn(join(stateDir, 'project'));
  const lock = join(stateDir, 'sessions', SESSION, 'autonomia', 'run.lock');

  writeRunState(stateDir, SESSION, state);
  mkdirSync(lock);
  writeFileSync(join(lock, `${ String(process.pid) }_owner`), '');
  t.mock.method(Atomics, 'wait', () => {
    writeRunState(stateDir, SESSION, {
      ...state, endedAt: '2026-12-20T09:00:00.000Z', endReason: 'off',
    });
    rmSync(lock, { recursive: true });
  }, { times: 1 });

  assert.equal(prepareRun(stateDir, SESSION).kind, 'ended');
  assert.equal(readSessionRun(stateDir, SESSION).kind, 'ended');
});

test('prepares no state directory for a tool call without a run', (t) => {
  const stateDir = join(makeTempDir(t), 'state');

  assert.deepEqual(prepareRun(stateDir, SESSION), { kind: 'none' });
  assert.equal(existsSync(stateDir), false);
});

test('returns none when the session has no run state', (t) => {
  assert.deepEqual(readSessionRun(makeTempDir(t), SESSION), { kind: 'none' });
});

test('returns an active run with the fields Claude Code wrote', (t) => {
  const stateDir = makeTempDir(t);
  const projectRoot = join(stateDir, 'project');
  const workRoot = join(stateDir, 'worktree');

  writeRunState(stateDir, SESSION, {
    ...getRunState(projectRoot, SESSION, STARTED_AT), workRoot,
  });

  assert.deepEqual(readSessionRun(stateDir, SESSION), {
    kind: 'active',
    run: {
      runId: '2026-12-20T08-00-00Z',
      runDirectory: join(
        projectRoot, '.yapus', 'afk', 'claude', '2026-12', SESSION, '20T08-00-00Z',
      ),
      projectRoot,
      workRoot,
      deadline: '2026-12-20T20:00:00.000Z',
    },
  });
});

test('returns an ended run once the state holds its end', (t) => {
  const stateDir = makeTempDir(t);

  writeRunState(stateDir, SESSION, {
    ...getRunState(join(stateDir, 'project'), SESSION, STARTED_AT),
    endedAt: '2026-12-20T09:00:00.000Z', endReason: 'off',
  });

  assert.equal(readSessionRun(stateDir, SESSION).kind, 'ended');
});

test('returns an active run for a state whose end is null', (t) => {
  const stateDir = makeTempDir(t);

  writeStateText(stateDir, JSON.stringify({ ...stateIn('/project'), endedAt: 'null' })
    .replaceAll('"null"', 'null'));

  assert.equal(readSessionRun(stateDir, SESSION).kind, 'active');
});

test('takes the project root as the work root of a state whose work root is null', (t) => {
  const stateDir = makeTempDir(t);

  writeStateText(stateDir, JSON.stringify({ ...stateIn('/project'), workRoot: 'null' })
    .replaceAll('"null"', 'null'));

  assert.deepEqual(readSessionRun(stateDir, SESSION), {
    kind: 'active',
    run: {
      runId: '2026-12-20T08-00-00Z',
      runDirectory: '/project/.yapus/afk/claude/2026-12/session-1/20T08-00-00Z',
      projectRoot: '/project', workRoot: '/project', deadline: '2026-12-20T20:00:00.000Z',
    },
  });
});

test('returns invalid with the path of a state that is not JSON', (t) => {
  const stateDir = makeTempDir(t);
  const path = writeStateText(stateDir, '{');

  assert.deepEqual(readSessionRun(stateDir, SESSION), { kind: 'invalid', path });
});

test('returns invalid with the path of a state whose deadline is no ISO time', (t) => {
  const stateDir = makeTempDir(t);
  const path = writeStateText(stateDir, JSON.stringify({
    ...stateIn('/project'), deadline: 'tomorrow',
  }));

  assert.deepEqual(readSessionRun(stateDir, SESSION), { kind: 'invalid', path });
});

test('returns invalid with the path of a state whose end is no ISO time', (t) => {
  const stateDir = makeTempDir(t);
  const path = writeStateText(stateDir, JSON.stringify({
    ...stateIn('/project'), endedAt: 'later',
  }));

  assert.deepEqual(readSessionRun(stateDir, SESSION), { kind: 'invalid', path });
});

test('returns invalid for a state without billing, as Claude Code\'s reader does', (t) => {
  const stateDir = makeTempDir(t);
  const path = writeStateText(stateDir, JSON.stringify({
    ...stateIn('/project'), billing: undefined,
  }));

  assert.deepEqual(readSessionRun(stateDir, SESSION), { kind: 'invalid', path });
  assert.deepEqual(readRunState(stateDir, SESSION), { kind: 'invalid', path });
});

test('returns invalid for a state whose plugin data directory is not absolute', (t) => {
  const stateDir = makeTempDir(t);
  const path = writeStateText(stateDir, JSON.stringify({
    ...stateIn('/project'), pluginDataDir: 'plugin-data',
  }));

  assert.deepEqual(readSessionRun(stateDir, SESSION), { kind: 'invalid', path });
});

test('throws on a session id that is not safe as a file name', (t) => {
  assert.throws(() => readSessionRun(makeTempDir(t), '../other'), /Invalid session id/u);
});
