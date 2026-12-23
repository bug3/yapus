import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { getOutcome } from '../../../../../../hooks/claude/autonomia/afk/recall/get-outcome.ts';
import {
  MAX_CHARACTERS,
} from '../../../../../../hooks/claude/autonomia/afk/recall/get-pointer.ts';
import {
  getRunStatePath,
} from '../../../../../../hooks/claude/shared/afk/state/get-run-state-path.ts';
import type {
  RunState,
} from '../../../../../../hooks/claude/shared/afk/state/read-run-state.ts';
import {
  writeRunState,
} from '../../../../../../hooks/claude/autonomia/afk/state/write-run-state.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';
import { getRunState } from '../../../shared/afk/helpers/make-afk-run.ts';

const SESSION_ID = 's1';
const TIME = '2026-11-30T12:00:00.000Z';
const STATE = getRunState('/work/app', SESSION_ID, '2026-11-30T11:23:04.539Z');
const COMPACT = makeStart('compact');

test('adds the pointer to the run text and the run directory at compact in a run', async (t) => {
  const dataDir = writeState(t, STATE);
  const pointer = 'An /afk run is active in this session. Read its run text again before your'
    + ' next step: `.yapus/afk/claude/2026-11/s1/30T11-23-04Z/run.md`. Its files are in'
    + ' `.yapus/afk/claude/2026-11/s1/30T11-23-04Z` under the project root.';

  assert.deepEqual(await getOutcome({ stdinText: COMPACT, dataDir, time: TIME }), {
    kind: 'output',
    json: JSON.stringify({
      hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: pointer },
    }),
  });
});

// A session id is 36 characters, so the run directory of the pointer has the
// same length under any project root.
test('adds the pointer within 400 characters under a project root of 300', async (t) => {
  const projectRoot = `/${ 'p'.repeat(299) }`;
  const sessionId = '0'.repeat(36);
  const state = getRunState(projectRoot, sessionId, '2026-11-30T11:23:04.539Z');
  const dataDir = makeTempDir(t);

  writeRunState(dataDir, sessionId, state);

  const pointer = 'An /afk run is active in this session. Read its run text again before your'
    + ` next step: \`.yapus/afk/claude/2026-11/${ sessionId }/30T11-23-04Z/run.md\`.`
    + ` Its files are in \`.yapus/afk/claude/2026-11/${ sessionId }/30T11-23-04Z\` under the`
    + ' project root.';

  const stdinText = JSON.stringify({ session_id: sessionId, source: 'compact' });

  assert.deepEqual(await getOutcome({ stdinText, dataDir, time: TIME }), {
    kind: 'output',
    json: JSON.stringify({
      hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: pointer },
    }),
  });
  assert.ok(pointer.length <= MAX_CHARACTERS);
});

test('adds the pointer by absolute paths in a run with another work root', async (t) => {
  const dataDir = writeState(t, { ...STATE, workRoot: '/work/app-worktree' });
  const pointer = 'An /afk run is active in this session. Read its run text again before your'
    + ' next step: `/work/app/.yapus/afk/claude/2026-11/s1/30T11-23-04Z/run.md`. Its files are in'
    + ' `/work/app/.yapus/afk/claude/2026-11/s1/30T11-23-04Z` under the project root.';

  assert.deepEqual(await getOutcome({ stdinText: COMPACT, dataDir, time: TIME }), {
    kind: 'output',
    json: JSON.stringify({
      hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: pointer },
    }),
  });
});

// Two absolute run directories under a state root of 66 characters pass 400,
// so the pointer gives them under the project root.
test('adds the pointer under the project root in a two-root run of a long root', async (t) => {
  const projectRoot = `/${ 'p'.repeat(65) }`;
  const sessionId = '0'.repeat(36);
  const state = getRunState(projectRoot, sessionId, '2026-11-30T11:23:04.539Z');
  const dataDir = makeTempDir(t);

  writeRunState(dataDir, sessionId, { ...state, workRoot: `${ projectRoot }-worktree` });

  const pointer = 'An /afk run is active in this session. Read its run text again before your'
    + ` next step: \`.yapus/afk/claude/2026-11/${ sessionId }/30T11-23-04Z/run.md\`.`
    + ` Its files are in \`.yapus/afk/claude/2026-11/${ sessionId }/30T11-23-04Z\` under the`
    + ' project root.';

  const stdinText = JSON.stringify({ session_id: sessionId, source: 'compact' });

  assert.deepEqual(await getOutcome({ stdinText, dataDir, time: TIME }), {
    kind: 'output',
    json: JSON.stringify({
      hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: pointer },
    }),
  });
});

// The afk hooks act on the run state alone, whatever orchestra's mode.
test('adds the pointer while orchestra is off in the session', async (t) => {
  const dataDir = writeState(t, STATE);

  mkdirSync(join(dataDir, 'sessions', SESSION_ID, 'orchestra'), { recursive: true });
  writeFileSync(join(dataDir, 'sessions', SESSION_ID, 'orchestra', 'mode'), 'off\n');

  assert.equal((await getOutcome({ stdinText: COMPACT, dataDir, time: TIME })).kind, 'output');
});

for (const source of ['startup', 'resume', 'clear']) {
  test(`is silent at ${ source } in a run`, async (t) => {
    const dataDir = writeState(t, STATE);

    assert.deepEqual(await getOutcome({ stdinText: makeStart(source), dataDir, time: TIME }), {
      kind: 'silence',
    });
  });
}

test('is silent at compact with no run', async (t) => {
  assert.deepEqual(await getOutcome({ stdinText: COMPACT, dataDir: makeTempDir(t), time: TIME }), {
    kind: 'silence',
  });
});

test('is silent at compact after the run ended', async (t) => {
  const ended: RunState = { ...STATE, endedAt: '2026-11-30T12:00:00.000Z', endReason: 'off' };

  const dataDir = writeState(t, ended);

  assert.deepEqual(await getOutcome({ stdinText: COMPACT, dataDir, time: TIME }), {
    kind: 'silence',
  });
});

for (const dataDir of [undefined, '']) {
  test(`is silent at compact with a data dir of ${ String(dataDir) }`, async () => {
    assert.deepEqual(await getOutcome({ stdinText: COMPACT, dataDir, time: TIME }), {
      kind: 'silence',
    });
  });
}

test('fails naming the state file when it is not a run state', async (t) => {
  const dataDir = makeTempDir(t);
  const path = getRunStatePath(dataDir, SESSION_ID);

  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, '{"runId":');

  assert.deepEqual(await getOutcome({ stdinText: COMPACT, dataDir, time: TIME }), {
    kind: 'failure',
    detail: `${ path } is not a run state; the afk run is not given back`,
  });
});

test('fails on stdin that is not JSON', async (t) => {
  assert.deepEqual(await getOutcome({ stdinText: '{', dataDir: makeTempDir(t), time: TIME }), {
    kind: 'failure',
    detail: 'stdin is not JSON; the afk run is not given back',
  });
});

test('fails with the pointer\'s cause when the pointer passes 400 characters', async (t) => {
  const runDirectory = join(STATE.projectRoot, 'd'.repeat(MAX_CHARACTERS));
  const long: RunState = { ...STATE, runDirectory };
  const dataDir = writeState(t, long);
  const outcome = await getOutcome({ stdinText: COMPACT, dataDir, time: TIME });

  assert.ok(outcome.kind === 'failure');
  assert.match(
    outcome.detail,
    /^the pointer has \d+ characters, over 400; shorten the line in .*pointer\.md; the afk run is not given back$/u,
  );
});

function makeStart(source: string): string {
  return JSON.stringify({ session_id: SESSION_ID, source });
}

function writeState(t: TestContext, state: RunState): string {
  const dataDir = makeTempDir(t);

  writeRunState(dataDir, SESSION_ID, state);

  return dataDir;
}
