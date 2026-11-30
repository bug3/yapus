import assert from 'node:assert/strict';
import { symlinkSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { test } from 'node:test';
import {
  writeRunState,
} from '../../../../../../hooks/claude/delegator/afk/state/write-run-state.ts';
import {
  getActiveRefusal,
} from '../../../../../../hooks/claude/delegator/afk/undo/get-active-refusal.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';
import { makeTempRepo } from '../../../../../helpers/make-temp-repo.ts';
import { type AfkRun, getRunState, makeAfkRun, SESSION_ID } from '../helpers/make-afk-run.ts';

const ASKING = 'asking-session';
const OTHER = 'other-session';
const LATER = '2026-12-01T09:00:00.000Z';

test('passes when every run of the project has ended', (t) => {
  const run = makeAfkRun(t, { state: { endedAt: LATER, endReason: 'finished' } });

  assert.equal(getActiveRefusal(run.dataDir, getAsker(run, ASKING)), undefined);
});

test('passes when the only active run is of another repository', (t) => {
  const run = makeAfkRun(t, { state: { endedAt: LATER, endReason: 'off' } });

  writeRunState(run.dataDir, OTHER, getRunState(makeTempRepo(t), OTHER, LATER));

  assert.equal(getActiveRefusal(run.dataDir, getAsker(run, ASKING)), undefined);
});

test('passes when no session has a run state', (t) => {
  assert.equal(getActiveRefusal(makeTempDir(t), {
    sessionId: ASKING,
    projectRoot: '/work/app',
    runDirectory: '/work/app/.yapus/afk/2026-11/30T11-23-04Z_gone',
    runSessionId: 'gone',
  }), undefined);
});

test('refuses the asking session\'s active run', (t) => {
  const run = makeAfkRun(t);

  assert.equal(
    getActiveRefusal(run.dataDir, getAsker(run, SESSION_ID)),
    `the run ${ basename(run.state.runDirectory) } is still active in this session; `
      + 'end it with /afk off before undoing a run',
  );
});

test('refuses a later active run of the project in the session that started this one', (t) => {
  const run = makeAfkRun(t, { state: { endedAt: LATER, endReason: 'off' } });
  const later = getRunState(run.projectRoot, SESSION_ID, LATER);

  writeRunState(run.dataDir, SESSION_ID, later);

  assert.equal(
    getActiveRefusal(run.dataDir, getAsker(run, ASKING)),
    `the run ${ basename(later.runDirectory) } of this repository is active in session `
      + `${ SESSION_ID }; end it there with /afk off before undoing a run`,
  );
});

test('refuses an active run of a project root below the top of the repository', (t) => {
  const run = makeAfkRun(t, { state: { endedAt: LATER, endReason: 'off' } });
  const below = getRunState(join(run.projectRoot, '.yapus'), OTHER, LATER);

  writeRunState(run.dataDir, OTHER, below);

  assert.equal(
    getActiveRefusal(run.dataDir, getAsker(run, ASKING)),
    `the run ${ basename(below.runDirectory) } of this repository is active in session `
      + `${ OTHER }; end it there with /afk off before undoing a run`,
  );
});

test('refuses an active run of the project named through a link', (t) => {
  const run = makeAfkRun(t, { state: { endedAt: LATER, endReason: 'off' } });
  const link = join(makeTempDir(t), 'link');

  const linked = getRunState(link, OTHER, LATER);

  symlinkSync(run.projectRoot, link);
  writeRunState(run.dataDir, OTHER, linked);

  assert.equal(
    getActiveRefusal(run.dataDir, getAsker(run, ASKING)),
    `the run ${ basename(linked.runDirectory) } of this repository is active in session `
      + `${ OTHER }; end it there with /afk off before undoing a run`,
  );
});

test('refuses when the state of the session that started the run cannot be read', (t) => {
  const run = makeAfkRun(t);
  const path = join(run.dataDir, 'sessions', `${ SESSION_ID }.afk.json`);

  writeFileSync(path, 'not json');

  assert.equal(
    getActiveRefusal(run.dataDir, getAsker(run, ASKING)),
    `the run state ${ path } of the session that started `
      + `${ basename(run.state.runDirectory) } cannot be read; `
      + 'fix or remove it before undoing the run',
  );
});

function getAsker(run: AfkRun, sessionId: string): Parameters<typeof getActiveRefusal>[1] {
  return {
    sessionId,
    projectRoot: run.projectRoot,
    runDirectory: run.state.runDirectory,
    runSessionId: SESSION_ID,
  };
}
