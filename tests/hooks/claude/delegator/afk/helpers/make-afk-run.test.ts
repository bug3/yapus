import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  readRunState,
} from '../../../../../../hooks/claude/delegator/afk/state/read-run-state.ts';
import { runGit } from '../../../../../helpers/run-git.ts';
import { getRunState, makeAfkRun, SESSION_ID } from './make-afk-run.ts';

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

test('keeps the data dir apart from the repository', (t) => {
  const { projectRoot, dataDir } = makeAfkRun(t);
  const statePath = join(dataDir, 'sessions', 'afk-session_afk.json');

  assert.deepEqual([dataDir.startsWith(projectRoot), existsSync(statePath)], [false, true]);
});
