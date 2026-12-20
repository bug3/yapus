import assert from 'node:assert/strict';
import fs, { appendFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { dirname, join } from 'node:path';
import { type TestContext, test } from 'node:test';
import {
  admitLaunch,
  countLaunches,
  formatJudgeLine,
  MAX_ASKED_JUDGE_LAUNCHES,
  readLaunchLog,
} from '../../../../../../hooks/claude/shared/gates/launch/admit-launch.ts';
import type { Launch } from '../../../../../../hooks/claude/shared/gates/launch/parse-launch.ts';
import {
  writeRunState,
} from '../../../../../../hooks/claude/autonomia/afk/state/write-run-state.ts';
import { openWork } from '../../../../../../hooks/shared/history/work-record.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';
import {
  type AfkRun,
  type AfkRunOptions,
  makeAfkRun,
} from '../../afk/helpers/make-afk-run.ts';

const RUN_REFUSAL = "the run's launch limit is used up; "
  + 'go on in this session without new subagents';
const JUDGE_TYPE = 'orchestra:diff-reviewer';
const REVIEW = { kind: 'review', paths: ['src/**'] };
const FINISH_LIST = {
  items: [
    { id: 'F1', text: 'one', check: REVIEW },
    { id: 'F2', text: 'two', check: REVIEW },
    { id: 'F3', text: 'three', check: { kind: 'command', command: 'true', limitSeconds: 60 } },
    { id: 'F12', text: 'twelve', check: REVIEW },
  ],
  fences: [],
};
// The checkpoint of a task that session s1 writes.
const POINT = {
  source: { client: 'claude', session: 's1', line: 1 },
  task: 'ttl',
  decisions: [],
  summary: 'changed',
  next: 'test',
} as const;
const STAMP = { revision: 'r1', branch: 'main', worktree: '/project', digest: 'd1', changed: 0 };

test('admits a launch and counts it in the session log', (t) => {
  const dataDir = makeTempDir(t);

  assert.equal(admitLaunch(dataDir, makeLaunch('s1')), undefined);
  assert.equal(
    readFileSync(join(dataDir, 'sessions', 's1', 'orchestra', 'launches.log'), 'utf8'),
    '+\n',
  );
});

test('refuses the launch past the default limit of 60', (t) => {
  const dataDir = makeSessionLog(t, 60);

  assert.equal(
    admitLaunch(dataDir, makeLaunch('s1')),
    '60 subagents were launched in this session and its limit is 60; the person can raise it '
      + 'with /orchestra:agent-limit <n>',
  );
});

test('states the count and the limit when the count is past the limit', (t) => {
  const dataDir = makeSessionLog(t, 7);

  mkdirSync(join(dataDir, 'global', 'orchestra'), { recursive: true });
  writeFileSync(join(dataDir, 'global', 'orchestra', 'launch-limit'), '5\n');

  assert.equal(
    admitLaunch(dataDir, makeLaunch('s1')),
    '7 subagents were launched in this session and its limit is 5; the person can raise it '
      + 'with /orchestra:agent-limit <n>',
  );
});

test('takes the limit the person wrote', (t) => {
  const dataDir = makeSessionLog(t, 60);

  mkdirSync(join(dataDir, 'global', 'orchestra'), { recursive: true });
  writeFileSync(join(dataDir, 'global', 'orchestra', 'launch-limit'), '61\n');

  assert.equal(admitLaunch(dataDir, makeLaunch('s1')), undefined);
});

test('refuses on a limit file that holds no whole number', (t) => {
  const dataDir = makeTempDir(t);
  const limitPath = join(dataDir, 'global', 'orchestra', 'launch-limit');

  mkdirSync(dirname(limitPath), { recursive: true });
  writeFileSync(limitPath, 'many\n');

  assert.equal(
    admitLaunch(dataDir, makeLaunch('s1')),
    `${ limitPath } holds no whole number; the person writes one there, such as 60`,
  );
});

test('takes the session limit over the global one', (t) => {
  const dataDir = makeSessionLog(t, 5);

  writeSessionLimit(dataDir, 's1', '5\n');
  mkdirSync(join(dataDir, 'global', 'orchestra'), { recursive: true });
  writeFileSync(join(dataDir, 'global', 'orchestra', 'launch-limit'), '99\n');

  assert.equal(
    admitLaunch(dataDir, makeLaunch('s1')),
    '5 subagents were launched in this session and its limit is 5; the person can raise it '
      + 'with /orchestra:agent-limit <n>',
  );
});

test('leaves another session on the global limit', (t) => {
  const dataDir = makeSessionLog(t, 5);

  writeSessionLimit(dataDir, 's1', '5\n');
  mkdirSync(join(dataDir, 'global', 'orchestra'), { recursive: true });
  writeFileSync(join(dataDir, 'global', 'orchestra', 'launch-limit'), '6\n');
  mkdirSync(join(dataDir, 'launches'), { recursive: true });
  mkdirSync(join(dataDir, 'sessions', 's2', 'orchestra'), { recursive: true });
  writeFileSync(join(dataDir, 'sessions', 's2', 'orchestra', 'launches.log'), '+\n'.repeat(5));

  assert.equal(admitLaunch(dataDir, makeLaunch('s2')), undefined);
});

test('refuses on a session limit file that holds no whole number', (t) => {
  const dataDir = makeTempDir(t);

  mkdirSync(join(dataDir, 'global', 'orchestra'), { recursive: true });
  writeFileSync(join(dataDir, 'global', 'orchestra', 'launch-limit'), '99\n');
  writeSessionLimit(dataDir, 's1', 'many\n');

  assert.equal(
    admitLaunch(dataDir, makeLaunch('s1')),
    `${ join(dataDir, 'sessions', 's1', 'orchestra', 'launch-limit') } holds no whole number; `
      + 'the person writes one there, such as 60',
  );
});

test('refuses on a global limit file with no whole number when the session has none', (t) => {
  const dataDir = makeTempDir(t);

  mkdirSync(join(dataDir, 'global', 'orchestra'), { recursive: true });
  writeFileSync(join(dataDir, 'global', 'orchestra', 'launch-limit'), 'many\n');
  writeSessionLimit(dataDir, 's2', '3\n');

  assert.equal(
    admitLaunch(dataDir, makeLaunch('s1')),
    `${ join(dataDir, 'global', 'orchestra', 'launch-limit') } holds no whole number; `
      + 'the person writes one there, such as 60',
  );
});

test('admits the 60th launch when no limit file exists', (t) => {
  const dataDir = makeSessionLog(t, 59);

  assert.equal(admitLaunch(dataDir, makeLaunch('s1')), undefined);
  assert.equal(countLaunches(dataDir, 's1'), 60);
});

test('counts only the launches of the given session', (t) => {
  const dataDir = makeSessionLog(t, 3);

  mkdirSync(join(dataDir, 'sessions', 's2', 'orchestra'), { recursive: true });
  writeFileSync(join(dataDir, 'sessions', 's2', 'orchestra', 'launches.log'), '+\n'.repeat(7));

  assert.equal(countLaunches(dataDir, 's1'), 3);
  assert.equal(countLaunches(dataDir, 's3'), 0);
});

test('reads one line for each launch admitted, and none for a session with no log', (t) => {
  const dataDir = makeSessionLog(t, 0);

  mkdirSync(join(dataDir, 'sessions', 's1', 'orchestra'), { recursive: true });
  writeFileSync(
    join(dataDir, 'sessions', 's1', 'orchestra', 'launches.log'),
    '+\njudge 2026-11-30T12-00-00Z F1\n',
  );

  assert.deepEqual(readLaunchLog(dataDir, 's1'), ['+', 'judge 2026-11-30T12-00-00Z F1']);
  assert.deepEqual(readLaunchLog(dataDir, 's2'), []);
});

test('in a run below its limit admits a launch and counts it', (t) => {
  const run = makeRunAtLimit(t, 1);

  writeSessionLimit(run.dataDir, run.sessionId, '2\n');

  assert.equal(admitLaunch(run.dataDir, makeLaunch(run.sessionId)), undefined);
  assert.equal(countLaunches(run.dataDir, run.sessionId), 2);
});

test('in a run at its limit refuses without naming the person', (t) => {
  const run = makeRunAtLimit(t, 2);
  const refusal = admitLaunch(run.dataDir, makeLaunch(run.sessionId));

  assert.equal(refusal, RUN_REFUSAL);
  assert.doesNotMatch(refusal, /person/u);
  assert.equal(countLaunches(run.dataDir, run.sessionId), 2);
});

test('counts a review that returns BLOCKED or QUESTIONS as one of three', (t) => {
  const run = makeRunAtLimit(t, 2);

  assert.equal(judge(run, 'F2'), undefined);
  appendRow(run, { kind: 'judge', item: 'F2', diff: 'judge/F2.diff', hash: 'h' });
  appendRow(run, { kind: 'judge-agent', item: 'F2', agentId: 'a1' });
  assert.equal(judge(run, 'F2'), undefined);
  appendRow(run, { kind: 'judge-agent', item: 'F2', agentId: 'a2' });
  assert.equal(judge(run, 'F2'), undefined);
  appendRow(run, { kind: 'judge-agent', item: 'F2', agentId: 'a3' });
  assert.equal(judge(run, 'F2'), RUN_REFUSAL);
  assert.equal(countLaunches(run.dataDir, run.sessionId), 5);
});

test('counts a review that never reads its diff file as one of three', (t) => {
  const run = makeRunAtLimit(t, 2);

  appendRow(run, { kind: 'judge', item: 'F2', diff: 'judge/F2.diff', hash: 'h' });
  assert.equal(judge(run, 'F2'), undefined);
  assert.equal(judge(run, 'F2'), undefined);
  assert.equal(judge(run, 'F2'), undefined);
  assert.equal(judge(run, 'F2'), RUN_REFUSAL);
});

test('counts reviews launched before the first verdict lands, each as one of three', (t) => {
  const run = makeRunAtLimit(t, 2);
  const admitted = [judge(run, 'F2'), judge(run, 'F2'), judge(run, 'F2')];

  appendRow(run, { kind: 'verdict', item: 'F2', verdict: 'REWORK', hash: 'h', agentId: 'a1' });

  assert.deepEqual(admitted, [undefined, undefined, undefined]);
  assert.equal(judge(run, 'F2'), RUN_REFUSAL);
});

test('counts the reviews past the limit for each item apart', (t) => {
  const run = makeRunAtLimit(t, 2);
  const admitted = [judge(run, 'F1'), judge(run, 'F1'), judge(run, 'F1')];

  assert.deepEqual(admitted, [undefined, undefined, undefined]);
  assert.equal(judge(run, 'F12'), undefined);
  assert.equal(judge(run, 'F1'), RUN_REFUSAL);
});

test('leaves the three to the reviews past the limit, whatever the verdicts', (t) => {
  const run = makeRunAtLimit(t, 0);
  const withinLimit = [judge(run, 'F1'), judge(run, 'F1')];

  appendRow(run, { kind: 'verdict', item: 'F1', verdict: 'REWORK', hash: 'h', agentId: 'a1' });
  appendRow(run, { kind: 'verdict', item: 'F1', verdict: 'REWORK', hash: 'h', agentId: 'a2' });
  appendRow(run, { kind: 'verdict', item: 'F1', verdict: 'REWORK', hash: 'h', agentId: 'a3' });

  assert.deepEqual(withinLimit, [undefined, undefined]);
  assert.equal(judge(run, 'F1'), undefined);
  assert.equal(
    readFileSync(
      join(run.dataDir, 'sessions', run.sessionId, 'orchestra', 'launches.log'),
      'utf8',
    ),
    `+\n+\njudge ${ run.state.runId } F1\n`,
  );
});

test('starts the three again in a later run of the session', (t) => {
  const run = makeRunAtLimit(t, 2);
  const firstRun = [judge(run, 'F2'), judge(run, 'F2'), judge(run, 'F2')];
  const laterRun = { ...run.state, runId: '2026-12-01T00-00-00Z' };

  writeRunState(run.dataDir, run.sessionId, laterRun);

  assert.deepEqual(firstRun, [undefined, undefined, undefined]);
  assert.equal(judge(run, 'F2'), undefined);
});

test('admits past the limit a review of the list or the direction the record asked', (t) => {
  const run = makeRunAtLimit(t, 2);

  appendRow(run, { kind: 'judge', item: 'R0', diff: 'judge/R0.diff', hash: 'h0' });
  appendRow(run, { kind: 'judge', item: 'R3', diff: 'judge/R3.diff', hash: 'h3' });
  appendRow(run, { kind: 'judge', item: 'D1', diff: 'judge/D1.diff', hash: 'd1' });

  assert.deepEqual(
    [judge(run, 'R0'), judge(run, 'R3'), judge(run, 'D1')],
    [undefined, undefined, undefined],
  );
  assert.deepEqual(readLaunchLog(run.dataDir, run.sessionId).slice(2), [
    `judge ${ run.state.runId } R0`,
    `judge ${ run.state.runId } R3`,
    `judge ${ run.state.runId } D1`,
  ]);
});

test('counts the reviews of a list revision past the limit as one of three', (t) => {
  const run = makeRunAtLimit(t, 2);

  appendRow(run, { kind: 'judge', item: 'R1', diff: 'judge/R1.diff', hash: 'h1' });
  const admitted = [judge(run, 'R1'), judge(run, 'R1'), judge(run, 'R1')];

  assert.deepEqual(admitted, [undefined, undefined, undefined]);
  assert.equal(judge(run, 'R1'), RUN_REFUSAL);
});

test('admits a list or direction review past the limit only until its verdict', (t) => {
  const run = makeRunAtLimit(t, 2);

  appendRow(run, { kind: 'judge', item: 'R1', diff: 'judge/R1.diff', hash: 'h1' });
  appendRow(run, { kind: 'judge', item: 'D1', diff: 'judge/D1.diff', hash: 'd1' });
  // A verdict on another hash, and a word that is no verdict, answer nothing.
  appendRow(run, { kind: 'verdict', item: 'R1', verdict: 'APPROVE', hash: 'h0', agentId: 'a' });
  appendRow(run, { kind: 'verdict', item: 'D1', verdict: 'BLOCKED', hash: 'd1', agentId: 'a' });
  const waiting = [judge(run, 'R1'), judge(run, 'D1')];

  appendRow(run, { kind: 'verdict', item: 'R1', verdict: 'APPROVE', hash: 'h1', agentId: 'a' });
  appendRow(run, { kind: 'verdict', item: 'D1', verdict: 'REWORK', hash: 'd1', agentId: 'a' });
  const answered = [judge(run, 'R1'), judge(run, 'D1')];

  // A later judge row of the id, on another hash, waits for its own verdict.
  appendRow(run, { kind: 'judge', item: 'R1', diff: 'judge/R1.diff', hash: 'h2' });

  assert.deepEqual(
    [waiting, answered, judge(run, 'R1')],
    [[undefined, undefined], [RUN_REFUSAL, RUN_REFUSAL], undefined],
  );
});

test('caps the list and direction reviews past the limit for the whole run', (t) => {
  const below = makeRunAtLimit(t, 2);
  const at = makeRunAtLimit(t, 2);

  writeAskedLog(below, MAX_ASKED_JUDGE_LAUNCHES - 1);
  writeAskedLog(at, MAX_ASKED_JUDGE_LAUNCHES);
  appendRow(below, { kind: 'judge', item: 'D99', diff: 'judge/D99.diff', hash: 'd' });
  appendRow(at, { kind: 'judge', item: 'D99', diff: 'judge/D99.diff', hash: 'd' });

  // A review of a finish item keeps its own three.
  assert.deepEqual(
    [judge(below, 'D99'), judge(at, 'D99'), judge(at, 'F1')],
    [undefined, RUN_REFUSAL, undefined],
  );
});

test('refuses past the limit a list or direction review the record never asked', (t) => {
  const run = makeRunAtLimit(t, 2);

  appendRow(run, { kind: 'judge', item: 'F2', diff: 'judge/F2.diff', hash: 'h' });

  assert.deepEqual(
    [judge(run, 'R1'), judge(run, 'D1'), judge(run, 'R01'), judge(run, 'D0')],
    [RUN_REFUSAL, RUN_REFUSAL, RUN_REFUSAL, RUN_REFUSAL],
  );
});

test('in a run at its limit refuses a launch that is not the review of an item', (t) => {
  const run = makeRunAtLimit(t, 2);
  const launches = [
    makeLaunch(run.sessionId, 'orchestra:reader', '[standard] judge F1'),
    makeLaunch(run.sessionId, JUDGE_TYPE, '[deep] judge F1'),
    makeLaunch(run.sessionId, JUDGE_TYPE, '[standard] judge F1 again'),
    makeLaunch(run.sessionId, JUDGE_TYPE, '[standard] judge F0'),
  ];

  assert.deepEqual(
    launches.map((launch) => admitLaunch(run.dataDir, launch)),
    launches.map(() => RUN_REFUSAL),
  );
});

test('after the run has ended refuses as outside a run', (t) => {
  const run = makeRunAtLimit(t, 2, { endedAt: new Date().toISOString(), endReason: 'off' });

  assert.equal(
    admitLaunch(run.dataDir, makeLaunch(run.sessionId, JUDGE_TYPE, '[standard] judge F1')),
    '2 subagents were launched in this session and its limit is 2; the person can raise it '
      + 'with /orchestra:agent-limit <n>',
  );
});

test('refuses as outside a run when the run state is invalid or of another session', (t) => {
  const run = makeRunAtLimit(t, 2);
  const otherSession = 'other-session';

  mkdirSync(join(run.dataDir, 'launches'), { recursive: true });
  mkdirSync(join(run.dataDir, 'sessions', otherSession, 'orchestra'), { recursive: true });
  writeFileSync(
    join(run.dataDir, 'sessions', otherSession, 'orchestra', 'launches.log'),
    '+\n'.repeat(2),
  );
  writeSessionLimit(run.dataDir, otherSession, '2\n');

  assert.equal(
    admitLaunch(run.dataDir, makeLaunch(otherSession)),
    '2 subagents were launched in this session and its limit is 2; the person can raise it '
      + 'with /orchestra:agent-limit <n>',
  );

  mkdirSync(join(run.dataDir, 'sessions', run.sessionId, 'autonomia'), { recursive: true });
  writeFileSync(join(run.dataDir, 'sessions', run.sessionId, 'autonomia', 'afk.json'), '{');

  assert.equal(
    admitLaunch(run.dataDir, makeLaunch(run.sessionId)),
    '2 subagents were launched in this session and its limit is 2; the person can raise it '
      + 'with /orchestra:agent-limit <n>',
  );
});

test('in a run at its limit refuses the review of an item absent from the finish list', (t) => {
  const run = makeRunAtLimit(t, 2);

  assert.equal(judge(run, 'F4'), RUN_REFUSAL);
  assert.equal(countLaunches(run.dataDir, run.sessionId), 2);
});

test('in a run at its limit refuses the review of an item checked by a command', (t) => {
  const run = makeRunAtLimit(t, 2);

  assert.equal(judge(run, 'F3'), RUN_REFUSAL);
  assert.equal(countLaunches(run.dataDir, run.sessionId), 2);
});

test('in a run at its limit refuses the review of an item with no finish list', (t) => {
  const run = makeRunAtLimit(t, 2);

  rmSync(join(run.state.runDirectory, 'finish.json'));

  assert.equal(judge(run, 'F1'), RUN_REFUSAL);
});

test('in a run at its limit refuses the review of an item with a finish list not JSON', (t) => {
  const run = makeRunAtLimit(t, 2);

  writeFileSync(join(run.state.runDirectory, 'finish.json'), '{');

  assert.equal(judge(run, 'F1'), RUN_REFUSAL);
});

test('in a run at its limit refuses the review of an item with an unreadable finish list', (t) => {
  const run = makeRunAtLimit(t, 2);
  const finishPath = join(run.state.runDirectory, 'finish.json');

  rmSync(finishPath);
  mkdirSync(finishPath);

  assert.equal(judge(run, 'F1'), RUN_REFUSAL);
});

test('in a run below its limit admits the review of an item absent from the finish list', (t) => {
  const run = makeRunAtLimit(t, 1);

  rmSync(join(run.state.runDirectory, 'finish.json'));

  assert.equal(judge(run, 'F4'), undefined);
  assert.deepEqual(readLaunchLog(run.dataDir, run.sessionId), ['+', '+']);
});

test('refuses a launch on inherited work with no allowance as unknown, not exhausted', (t) => {
  const dataDir = makeInheritedWork(t, {});

  assert.equal(
    admitLaunch(dataDir, makeLaunch('s1')),
    'The inherited budget is unknown, not exhausted: the previous writer recorded no allowance. '
      + 'Go on without new subagents',
  );
  assert.equal(countLaunches(dataDir, 's1'), 0);
});

test('refuses a launch on inherited work with a spent allowance as exhausted', (t) => {
  const dataDir = makeInheritedWork(t, { remaining: 0 });

  assert.equal(
    admitLaunch(dataDir, makeLaunch('s1')),
    'The inherited budget is exhausted or the previous writer no longer owns this work',
  );
  assert.equal(countLaunches(dataDir, 's1'), 0);
});

test('reads the marker of an inherited budget once for a refused launch', (t) => {
  const dataDir = makeInheritedWork(t, {});
  const marker = join(dataDir, 'sessions', 's1', 'memento', 'handoff.json');
  const read = fs.readFileSync;
  const reads = t.mock.method(fs, 'readFileSync', (...args: Parameters<typeof read>) => (
    read(...args)));

  syncBuiltinESMExports();
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
  admitLaunch(dataDir, makeLaunch('s1'));

  assert.deepEqual(
    reads.mock.calls.map((call) => call.arguments[0]).filter((path) => path === marker),
    [marker],
  );
});

test('refuses a launch on an unreadable marker until the file it names is removed', (t) => {
  const dataDir = makeTempDir(t);
  const marker = writeMarker(dataDir, '{');
  const refusal = admitLaunch(dataDir, makeLaunch('s1'));

  rmSync(marker);

  assert.deepEqual([refusal, admitLaunch(dataDir, makeLaunch('s1'))], [
    unreadableRefusal(marker),
    undefined,
  ]);
});

test('refuses a launch on a marker that lacks a field, naming the file to remove', (t) => {
  const dataDir = makeTempDir(t);
  const marker = writeMarker(dataDir, '{"format":1}');

  assert.equal(
    admitLaunch(dataDir, makeLaunch('s1')),
    unreadableRefusal(marker),
  );
});

test('says that removing an unreadable marker lifts the limit of a task with no launch left',
  (t) => {
    const dataDir = makeInheritedWork(t, { remaining: 0 });
    const marker = join(dataDir, 'sessions', 's1', 'memento', 'handoff.json');

    mkdirSync(dirname(marker), { recursive: true });
    writeFileSync(marker, '{');
    const refusal = admitLaunch(dataDir, makeLaunch('s1'));

    rmSync(marker);

    assert.deepEqual([refusal, admitLaunch(dataDir, makeLaunch('s1'))], [
      unreadableRefusal(marker),
      undefined,
    ]);
  });

// The refusal of a launch on the marker at the path that cannot be read.
function unreadableRefusal(marker: string): string {
  return `The marker of the inherited budget ${ marker } cannot be read. Removing the file `
    + 'lifts the launch limit of any task this session holds; to keep that limit with the task, '
    + 'release the task through the Memento handoff before removing the file';
}

// A data directory whose session s1 holds the marker of an inherited budget,
// naming a work it writes in a store of its own that starts with the
// allowance given, or with none.
function makeInheritedWork(t: TestContext, start: { readonly remaining?: number }): string {
  const dataDir = makeTempDir(t);
  const store = { base: join(makeTempDir(t), '.yapus'), project: 'a'.repeat(64) };
  const { id, generation } = openWork(store, POINT, { stamp: STAMP, ...start });

  writeMarker(dataDir, JSON.stringify({ format: 1, ...store, id, generation }));

  return dataDir;
}

// Writes the text as session s1's marker of an inherited budget in the data
// directory and returns the marker's path.
function writeMarker(dataDir: string, text: string): string {
  const marker = join(dataDir, 'sessions', 's1', 'memento', 'handoff.json');

  mkdirSync(dirname(marker), { recursive: true });
  writeFileSync(marker, text);

  return marker;
}

// A run of the session whose launch limit file holds 2, with the launches
// already admitted, and whose finish list checks F1, F2 and F12 by a review
// and F3 by a command.
function makeRunAtLimit(
  t: TestContext,
  launches: number,
  state: AfkRunOptions['state'] = {},
): AfkRun {
  const run = makeAfkRun(t, { state });

  writeFileSync(join(run.state.runDirectory, 'finish.json'), JSON.stringify(FINISH_LIST));
  writeSessionLimit(run.dataDir, run.sessionId, '2\n');
  mkdirSync(join(run.dataDir, 'launches'), { recursive: true });
  mkdirSync(join(run.dataDir, 'sessions', run.sessionId, 'orchestra'), { recursive: true });
  writeFileSync(
    join(run.dataDir, 'sessions', run.sessionId, 'orchestra', 'launches.log'),
    '+\n'.repeat(launches),
  );

  return run;
}

// Writes the run's launch log as two launches within the limit, then the
// count of direction reviews of D1 admitted past it.
function writeAskedLog(run: AfkRun, count: number): void {
  writeFileSync(
    join(run.dataDir, 'sessions', run.sessionId, 'orchestra', 'launches.log'),
    `+\n+\n${ `${ formatJudgeLine(run.state.runId, 'D1') }\n`.repeat(count) }`,
  );
}

// The review of the item, launched by the main agent of the run's session.
function judge(run: AfkRun, item: string): string | undefined {
  const launch = makeLaunch(run.sessionId, JUDGE_TYPE, `[standard] judge ${ item }`);

  return admitLaunch(run.dataDir, launch);
}

function appendRow(run: AfkRun, row: Readonly<Record<string, string>>): void {
  const line = JSON.stringify({ n: 1, time: new Date().toISOString(), ...row });

  appendFileSync(join(run.state.runDirectory, 'record.jsonl'), `${ line }\n`);
}

function makeLaunch(
  sessionId: string,
  subagentType = 'orchestra:reader',
  description = '[standard] Find x',
): Launch {
  return {
    sessionId,
    caller: undefined,
    subagentType,
    description,
    toolUseId: undefined,
    promptId: undefined,
    model: undefined,
    effort: undefined,
  };
}

function writeSessionLimit(dataDir: string, sessionId: string, text: string): void {
  mkdirSync(join(dataDir, 'sessions', sessionId, 'orchestra'), { recursive: true });
  writeFileSync(join(dataDir, 'sessions', sessionId, 'orchestra', 'launch-limit'), text);
}

function makeSessionLog(t: TestContext, launches: number): string {
  const dataDir = makeTempDir(t);

  mkdirSync(join(dataDir, 'launches'));
  mkdirSync(join(dataDir, 'sessions', 's1', 'orchestra'), { recursive: true });
  writeFileSync(
    join(dataDir, 'sessions', 's1', 'orchestra', 'launches.log'),
    '+\n'.repeat(launches),
  );

  return dataDir;
}
