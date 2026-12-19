import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  readRunState,
} from '../../../../../../hooks/claude/shared/afk/state/read-run-state.ts';
import { runGit } from '../../../../../helpers/run-git.ts';
import { getRunState, makeAfkRun, SESSION_ID } from './make-afk-run.ts';
import {
  resolveStateDirectory,
} from '../../../../../../hooks/shared/state/resolve-state-directory.ts';

test('writes the state of an active run that reads back equal', (t) => {
  const run = makeAfkRun(t);

  assert.deepEqual(readRunState(run.dataDir, run.sessionId), { kind: 'run', state: run.state });
});

test('starts the run now, with a deadline 12 hours later and no end', (t) => {
  const before = Date.now();
  const { state } = makeAfkRun(t);
  const started = Date.parse(state.startedAt);

  assert.deepEqual(
    [
      started >= before && started <= Date.now(),
      Date.parse(state.deadline) - started,
      state.endedAt,
      state.endReason,
    ],
    [true, 12 * 60 * 60 * 1000, undefined, undefined],
  );
});

test('makes an empty run directory under .yapus/afk with an ignore file of everything', (t) => {
  const { projectRoot, state } = makeAfkRun(t);

  assert.deepEqual(
    [
      state.runDirectory.startsWith(join(projectRoot, '.yapus', 'afk', '')),
      readdirSync(state.runDirectory),
      readFileSync(join(projectRoot, '.yapus', 'afk', '.gitignore'), 'utf8'),
    ],
    [true, [], '*\n'],
  );
});

test('commits the files and leaves a clean tree, the run files ignored', (t) => {
  const { projectRoot } = makeAfkRun(t, { files: [{ path: 'src/a.ts', text: 'a\n' }] });

  assert.deepEqual(
    [
      runGit(['ls-files'], projectRoot),
      runGit(['status', '--porcelain', '--untracked-files=all'], projectRoot),
    ],
    ['src/a.ts\n', ''],
  );
});

test('commits an empty first commit for no files', (t) => {
  const { projectRoot } = makeAfkRun(t);

  assert.equal(runGit(['rev-list', '--count', 'HEAD'], projectRoot), '1\n');
});

test('replaces the state values the caller gives', (t) => {
  const run = makeAfkRun(t, { state: { plan: '2026-11/topic', planSource: 'prompt-log' } });

  assert.deepEqual(readRunState(run.dataDir, run.sessionId), {
    kind: 'run',
    state: {
      ...getRunState(run.projectRoot, SESSION_ID, run.state.startedAt),
      pluginDataDir: run.pluginDataDir,
      recordDirectory: run.state.recordDirectory,
      plan: '2026-11/topic',
      planSource: 'prompt-log',
    },
  });
});

test('names a record directory in a temporary directory, apart from the others', (t) => {
  const { projectRoot, dataDir, state } = makeAfkRun(t);
  const recordDirectory = String(state.recordDirectory);

  assert.deepEqual(
    [
      recordDirectory.startsWith(join(tmpdir(), '')),
      recordDirectory.endsWith(join('', 'decisions')),
      recordDirectory.startsWith(projectRoot),
      recordDirectory.startsWith(dataDir),
      existsSync(recordDirectory),
    ],
    [true, true, false, false, false],
  );
});

test('keeps the plugin data dir apart from the data dir and the repository', (t) => {
  const { projectRoot, dataDir, pluginDataDir, state } = makeAfkRun(t);

  assert.deepEqual(
    [
      state.pluginDataDir,
      pluginDataDir.startsWith(dataDir),
      dataDir.startsWith(pluginDataDir),
      pluginDataDir.startsWith(projectRoot),
      existsSync(pluginDataDir),
    ],
    [pluginDataDir, false, false, false, true],
  );
});

test('keeps the data dir apart from the repository', (t) => {
  const { projectRoot, dataDir } = makeAfkRun(t);
  const statePath = join(dataDir, 'sessions', 'afk-session', 'autonomia', 'afk.json');

  assert.deepEqual([dataDir.startsWith(projectRoot), existsSync(statePath)], [false, true]);
});

test('takes the project root as the work root without a worktree branch', (t) => {
  const { projectRoot, workRoot, state } = makeAfkRun(t);

  assert.deepEqual([workRoot, state.workRoot], [projectRoot, projectRoot]);
});

test('makes a clean linked worktree on the branch as the work root', (t) => {
  const { projectRoot, workRoot } = makeAfkRun(t, {
    files: [{ path: 'src/a.ts', text: 'a\n' }],
    worktreeBranch: 'afk/work',
  });

  assert.deepEqual(
    [
      workRoot.startsWith(join(projectRoot, '')),
      realpathSync(runGit(['rev-parse', '--git-common-dir'], workRoot).trim()),
      runGit(['branch', '--show-current'], workRoot),
      runGit(['ls-files'], workRoot),
      runGit(['status', '--porcelain', '--untracked-files=all'], workRoot),
    ],
    [false, realpathSync(join(projectRoot, '.git')), 'afk/work\n', 'src/a.ts\n', ''],
  );
});

test('keeps the state and run directory of a worktree run in the repository', (t) => {
  const run = makeAfkRun(t, { worktreeBranch: 'afk/work' });

  assert.deepEqual(
    [
      run.state.workRoot,
      run.state.projectRoot,
      run.state.runDirectory.startsWith(join(run.projectRoot, '.yapus', 'afk', '')),
      readRunState(run.dataDir, run.sessionId),
    ],
    [run.workRoot, run.projectRoot, true, { kind: 'run', state: run.state }],
  );
});

test('gives an environment whose plugin data directory resolves to the state directory', (t) => {
  const { env, dataDir } = makeAfkRun(t);

  assert.deepEqual(
    resolveStateDirectory(env.CLAUDE_PLUGIN_DATA, env),
    { kind: 'resolved', path: dataDir },
  );
});
