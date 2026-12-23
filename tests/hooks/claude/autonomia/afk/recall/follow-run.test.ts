import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import {
  recordLaunchLimit,
  restoreLaunchLimit,
} from '../../../../../../hooks/claude/autonomia/afk/command/words/record-launch-limit.ts';
import { followRun } from '../../../../../../hooks/claude/autonomia/afk/recall/follow-run.ts';
import { getOutcome } from '../../../../../../hooks/claude/autonomia/afk/recall/get-outcome.ts';
import {
  writeRunState,
} from '../../../../../../hooks/claude/autonomia/afk/state/write-run-state.ts';
import {
  readRunState,
} from '../../../../../../hooks/claude/shared/afk/state/read-run-state.ts';
import { LIMIT } from '../../../../../../hooks/shared/settings/read-limit.ts';
import { getSettingPath } from '../../../../../../hooks/shared/settings/resolve-setting.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';
import { getRunState } from '../../../shared/afk/helpers/make-afk-run.ts';

const STATE = getRunState('/work/app', 'first', '2026-12-18T14:54:21.551Z');
// The time of the row in the real case, five hours into the run.
const NOW = '2026-12-18T20:13:26.850Z';
const ENDED = { endedAt: '2026-12-18T16:00:00.000Z', endReason: 'finished' } as const;

interface Place {
  readonly dataDir: string;
  readonly projects: string;
}

// An active run of the session `first` and that session's transcript.
function makeRun(t: TestContext): Place {
  const dataDir = makeTempDir(t);
  const projects = makeTempDir(t);

  writeRunState(dataDir, 'first', STATE);
  writeFileSync(join(projects, 'first.jsonl'), '{"type":"user"}\n');

  return { dataDir, projects };
}

// The rows Claude Code 2.1.352 left at the end of a session that went on
// under a new id.
function continueIn({ projects }: Place, from: string, to: string): void {
  appendFileSync(join(projects, `${ from }.jsonl`), [
    { type: 'continued-in', timestamp: NOW, sessionId: from, continuedInSessionId: to },
    { type: 'cost-state', sessionId: from },
  ].map((row) => `${ JSON.stringify(row) }\n`).join(''));
}

function follow({ dataDir, projects }: Place, sessionId: string): Promise<boolean> {
  return followRun(dataDir, {
    sessionId, transcriptPath: join(projects, `${ sessionId }.jsonl`), time: NOW,
  });
}

function readRunId({ dataDir }: Place, sessionId: string): string | undefined {
  const read = readRunState(dataDir, sessionId);

  return read.kind === 'run' ? read.state.runId : undefined;
}

test('gives the run to the session the transcript names as its continuation', async (t) => {
  const place = makeRun(t);

  continueIn(place, 'first', 'second');

  assert.equal(await follow(place, 'second'), true);
  assert.equal(readRunId(place, 'second'), STATE.runId);
});

test('keeps one run state for both ids, so an end through one is seen by the other', async (t) => {
  const place = makeRun(t);

  continueIn(place, 'first', 'second');
  await follow(place, 'second');
  writeRunState(place.dataDir, 'second', { ...STATE, ...ENDED });

  const read = readRunState(place.dataDir, 'first');

  assert.equal(read.kind === 'run' && read.state.endReason, 'finished');
});

test('follows a run through a second new id', async (t) => {
  const place = makeRun(t);

  continueIn(place, 'first', 'second');
  await follow(place, 'second');
  writeFileSync(join(place.projects, 'second.jsonl'), '');
  continueIn(place, 'second', 'third');

  assert.equal(await follow(place, 'third'), true);
  assert.equal(readRunId(place, 'third'), STATE.runId);
});

test('leaves the run alone for a session no transcript names', async (t) => {
  const place = makeRun(t);

  continueIn(place, 'first', 'second');

  assert.equal(await follow(place, 'beside'), false);
  assert.equal(readRunId(place, 'beside'), undefined);
});

test('leaves an ended run with its session', async (t) => {
  const place = makeRun(t);

  writeRunState(place.dataDir, 'first', { ...STATE, ...ENDED });
  continueIn(place, 'first', 'second');

  assert.equal(await follow(place, 'second'), false);
});

test('never sees a later run of the session it once went on from', async (t) => {
  const place = makeRun(t);

  continueIn(place, 'first', 'second');
  await follow(place, 'second');
  writeRunState(place.dataDir, 'first', getRunState('/work/app', 'first', NOW));

  assert.equal(readRunId(place, 'second'), undefined);
});

test('leaves a run that began after the sessions parted', async (t) => {
  const place = makeRun(t);
  const later = getRunState('/work/app', 'first', '2026-12-18T20:20:00.000Z');

  continueIn(place, 'first', 'second');
  writeRunState(place.dataDir, 'first', later);

  assert.equal(await follow(place, 'second'), false);
});

test('waits for nothing when no run is active before its deadline', async (t) => {
  const place = makeRun(t);
  const start = performance.now();
  const isFollowing = await followRun(place.dataDir, {
    sessionId: 'second', transcriptPath: join(place.projects, 'second.jsonl'),
    time: '2026-12-19T20:00:00.000Z',
  });

  assert.equal(isFollowing, false);
  assert.ok(performance.now() - start < 1000);
});

test('waits for a continuation row that is written late', async (t) => {
  const place = makeRun(t);
  const following = follow(place, 'second');

  await wait(300);
  continueIn(place, 'first', 'second');

  assert.equal(await following, true);
});

test('carries the launch limit of the run once, also when the session is resumed', async (t) => {
  const place = makeRun(t);
  const { dataDir } = place;
  const limit = getSettingPath(dataDir, LIMIT, 'first');

  mkdirSync(dirname(limit), { recursive: true });
  recordLaunchLimit(dataDir, 'first', '200\n');
  writeFileSync(limit, '200\n');
  continueIn(place, 'first', 'second');

  assert.deepEqual([await follow(place, 'second'), await follow(place, 'second')], [true, false]);
  assert.equal(readFileSync(getSettingPath(dataDir, LIMIT, 'second'), 'utf8'), '200\n');
  restoreLaunchLimit(dataDir, 'second', 0);
  assert.throws(() => readFileSync(getSettingPath(dataDir, LIMIT, 'second')), /ENOENT/);
});

test('answers a fork that goes on with a run with the pointer to its run text', async (t) => {
  const place = makeRun(t);

  continueIn(place, 'first', 'second');

  const outcome = await getOutcome({
    stdinText: JSON.stringify({
      session_id: 'second', source: 'fork', transcript_path: join(place.projects, 'second.jsonl'),
    }),
    dataDir: place.dataDir,
    time: NOW,
  });

  assert.equal(outcome.kind, 'output');
  assert.match(JSON.stringify(outcome), /Read its run text again.*\/first\/18T14-54-21Z\/run\.md/);
});

test('answers a resume under the same id with silence', async (t) => {
  const place = makeRun(t);
  const outcome = await getOutcome({
    stdinText: JSON.stringify({
      session_id: 'first', source: 'resume', transcript_path: join(place.projects, 'first.jsonl'),
    }),
    dataDir: place.dataDir,
    time: NOW,
  });

  assert.deepEqual(outcome, { kind: 'silence' });
});
