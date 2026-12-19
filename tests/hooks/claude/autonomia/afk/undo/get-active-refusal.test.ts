import assert from 'node:assert/strict';
import { mkdirSync, renameSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { type TestContext, test } from 'node:test';
import {
  addRunToIndex,
} from '../../../../../../hooks/claude/shared/afk/run-index/read-run-index.ts';
import {
  getRunStatePath,
} from '../../../../../../hooks/claude/shared/afk/state/get-run-state-path.ts';
import {
  writeRunState,
} from '../../../../../../hooks/claude/autonomia/afk/state/write-run-state.ts';
import {
  getActiveRefusal,
} from '../../../../../../hooks/claude/autonomia/afk/undo/get-active-refusal.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';
import { makeTempRepo } from '../../../../../helpers/make-temp-repo.ts';
import {
  type AfkRun,
  type AfkRunOptions,
  getRunState,
  makeAfkRun,
  SESSION_ID,
} from '../../../shared/afk/helpers/make-afk-run.ts';
import { getRunName } from '../../../../../../hooks/shared/afk/get-run-directory.ts';

const ASKING = 'asking-session';
const OTHER = 'other-session';
const LATER = '2026-12-01T09:00:00.000Z';
// The time of the undo, before the deadline of a run started at STARTED_AT.
const ASKED_AT = '2026-11-30T12:00:00.000Z';
const STARTED_AT = '2026-11-30T11:23:04.539Z';
// A deadline, or the start of a run whose deadline is, a month before the undo.
const LONG_AGO = '2026-11-01T09:00:00.000Z';
const WORKTREE_BRANCH = 'feat/afk-work';

test('passes when every run of the project has ended', (t) => {
  const run = makeIndexedRun(t, { state: { endedAt: LATER, endReason: 'finished' } });

  assert.equal(getActiveRefusal(run.dataDir, getAsker(run, ASKING)), undefined);
});

test('passes when the only active run is of another repository', (t) => {
  const run = makeIndexedRun(t, { state: { endedAt: LATER, endReason: 'off' } });

  writeRunState(
    run.dataDir,
    OTHER,
    getRunState(makeTempRepo(t), OTHER, STARTED_AT),
  );

  assert.equal(getActiveRefusal(run.dataDir, getAsker(run, ASKING)), undefined);
});

test('refuses a planted run directory no entry of the run index names', (t) => {
  const run = makeIndexedRun(t, { state: { endedAt: LATER, endReason: 'off' } });
  const planted = join(dirname(dirname(run.state.runDirectory)), 'planted', '30T11-23-04Z');

  mkdirSync(planted, { recursive: true });

  assert.equal(
    getActiveRefusal(run.dataDir, {
      sessionId: ASKING,
      projectRoot: run.projectRoot,
      runDirectory: planted,
      runSessionId: 'planted',
      runId: '2026-11-30T11-23-04Z',
      time: ASKED_AT,
    }),
    'no run state of this machine names the run planted/30T11-23-04Z; '
      + 'only a run started here can be undone',
  );
});

test('refuses a link named for another run id that leads to the run directory', (t) => {
  const run = makeIndexedRun(t, { state: { endedAt: LATER, endReason: 'off' } });
  const link = join(dirname(run.state.runDirectory), '01T00-00-00Z');

  symlinkSync(run.state.runDirectory, link);

  assert.equal(
    getActiveRefusal(run.dataDir, {
      ...getAsker(run, ASKING),
      runDirectory: link,
      runId: `${ run.state.runId.slice(0, 8) }01T00-00-00Z`,
    }),
    `no run state of this machine names the run ${ SESSION_ID }/01T00-00-00Z; `
      + 'only a run started here can be undone',
  );
});

test('refuses the asking session\'s active run', (t) => {
  const run = makeIndexedRun(t);

  assert.equal(
    getActiveRefusal(run.dataDir, getAsker(run, SESSION_ID)),
    `the run ${ getRunName(run.state.runDirectory) } is still active in this session; `
      + 'end it with /afk off before undoing a run',
  );
});

test('refuses the asking session\'s active run past its deadline', (t) => {
  const run = makeIndexedRun(t, { state: { deadline: LONG_AGO } });

  assert.equal(
    getActiveRefusal(run.dataDir, getAsker(run, SESSION_ID)),
    `the run ${ getRunName(run.state.runDirectory) } is still active in this session; `
      + 'end it with /afk off before undoing a run',
  );
});

test('passes another session\'s run of the repository past its deadline', (t) => {
  const run = makeIndexedRun(t, { state: { endedAt: LATER, endReason: 'off' } });

  writeRunState(run.dataDir, OTHER, getRunState(run.projectRoot, OTHER, LONG_AGO));

  assert.equal(getActiveRefusal(run.dataDir, getAsker(run, ASKING)), undefined);
});

test('passes a run whose session has since started and ended another run', (t) => {
  const run = makeIndexedRun(t, { state: { endedAt: LATER, endReason: 'off' } });

  writeRunState(run.dataDir, SESSION_ID, {
    ...getRunState(run.projectRoot, SESSION_ID, LATER),
    endedAt: LATER,
    endReason: 'off',
  });

  assert.equal(getActiveRefusal(run.dataDir, getAsker(run, ASKING)), undefined);
});

test('refuses an active run of a project root below the top of the repository', (t) => {
  const run = makeIndexedRun(t, { state: { endedAt: LATER, endReason: 'off' } });
  const below = getRunState(join(run.projectRoot, '.yapus'), OTHER, STARTED_AT);

  writeRunState(run.dataDir, OTHER, below);

  assert.equal(
    getActiveRefusal(run.dataDir, getAsker(run, ASKING)),
    `the run ${ getRunName(below.runDirectory) } of this repository is active in session `
      + `${ OTHER }; end it there with /afk off before undoing a run`,
  );
});

test('refuses an active run of the project named through a link', (t) => {
  const run = makeIndexedRun(t, { state: { endedAt: LATER, endReason: 'off' } });
  const link = join(makeTempDir(t), 'link');

  const linked = getRunState(link, OTHER, STARTED_AT);

  symlinkSync(run.projectRoot, link);
  writeRunState(run.dataDir, OTHER, linked);

  assert.equal(
    getActiveRefusal(run.dataDir, getAsker(run, ASKING)),
    `the run ${ getRunName(linked.runDirectory) } of this repository is active in session `
      + `${ OTHER }; end it there with /afk off before undoing a run`,
  );
});

test('refuses when the state of the session that started the run cannot be read', (t) => {
  const run = makeIndexedRun(t);
  const path = join(run.dataDir, 'sessions', `${ SESSION_ID }_afk.json`);

  writeFileSync(path, 'not json');

  assert.equal(
    getActiveRefusal(run.dataDir, getAsker(run, ASKING)),
    `the run state ${ path } of the session that started `
      + `${ getRunName(run.state.runDirectory) } cannot be read; `
      + 'fix or remove it before undoing the run',
  );
});

test('refuses an active run whose state file name holds a second underscore', (t) => {
  const run = makeIndexedRun(t, { state: { endedAt: LATER, endReason: 'off' } });
  const active = getRunState(run.projectRoot, OTHER, STARTED_AT);
  const path = getRunStatePath(run.dataDir, OTHER);

  writeRunState(run.dataDir, OTHER, active);
  renameSync(path, join(dirname(path), `${ OTHER }_x_afk.json`));

  assert.equal(
    getActiveRefusal(run.dataDir, getAsker(run, ASKING)),
    `the run ${ getRunName(active.runDirectory) } of this repository is active in session `
      + `${ OTHER }_x; end it there with /afk off before undoing a run`,
  );
});

test('passes an active run state named with no id', (t) => {
  const run = makeIndexedRun(t, { state: { endedAt: LATER, endReason: 'off' } });
  const path = getRunStatePath(run.dataDir, OTHER);

  writeRunState(run.dataDir, OTHER, getRunState(run.projectRoot, OTHER, STARTED_AT));
  renameSync(path, join(dirname(path), '_afk.json'));

  assert.equal(getActiveRefusal(run.dataDir, getAsker(run, ASKING)), undefined);
});

test('names the first session in name order when two active runs share the repository', (t) => {
  const run = makeIndexedRun(t, { state: { endedAt: LATER, endReason: 'off' } });
  const sessions = ['session-c', 'session-a', 'session-b'];
  const states = sessions.map((id) => getRunState(run.projectRoot, id, STARTED_AT));

  states.forEach((state, index) => {
    writeRunState(run.dataDir, sessions[index] ?? '', state);
  });

  assert.equal(
    getActiveRefusal(run.dataDir, getAsker(run, ASKING)),
    `the run ${ getRunName(states[1]?.runDirectory ?? '') } of this repository is active in `
      + 'session session-a; end it there with /afk off before undoing a run',
  );
});

test('refuses an undo from the main checkout while a run in a linked worktree is active', (t) => {
  const run = makeIndexedRun(t, {
    worktreeBranch: WORKTREE_BRANCH,
    state: { endedAt: LATER, endReason: 'off' },
  });
  const active = { ...getRunState(run.projectRoot, OTHER, STARTED_AT), workRoot: run.workRoot };

  writeRunState(run.dataDir, OTHER, active);

  assert.equal(
    getActiveRefusal(run.dataDir, getAsker(run, ASKING)),
    `the run ${ getRunName(active.runDirectory) } of this repository is active in session `
      + `${ OTHER }; end it there with /afk off before undoing a run`,
  );
});

test('refuses an undo in a linked worktree while a run in the main checkout is active', (t) => {
  const run = makeIndexedRun(t, {
    worktreeBranch: WORKTREE_BRANCH,
    state: { endedAt: LATER, endReason: 'off' },
  });
  const active = getRunState(run.projectRoot, OTHER, STARTED_AT);

  writeRunState(run.dataDir, OTHER, active);

  assert.equal(
    getActiveRefusal(run.dataDir, { ...getAsker(run, ASKING), projectRoot: run.workRoot }),
    `the run ${ getRunName(active.runDirectory) } of this repository is active in session `
      + `${ OTHER }; end it there with /afk off before undoing a run`,
  );
});

function getAsker(run: AfkRun, sessionId: string): Parameters<typeof getActiveRefusal>[1] {
  return {
    sessionId,
    projectRoot: run.projectRoot,
    runDirectory: run.state.runDirectory,
    runSessionId: SESSION_ID,
    runId: run.state.runId,
    time: ASKED_AT,
  };
}

// A run of makeAfkRun with its entry in the machine's run index, as the start
// writes it.
function makeIndexedRun(t: TestContext, options: AfkRunOptions = {}): AfkRun {
  const run = makeAfkRun(t, options);

  addRunToIndex(run.dataDir, { runDirectory: run.state.runDirectory, runId: run.state.runId });

  return run;
}
