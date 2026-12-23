import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PlanRow } from '../../../../../../../hooks/claude/shared/plans/read-plan-rows.ts';
import type {
  StoredRow,
} from '../../../../../../../hooks/claude/shared/afk/record/read-run-rows.ts';
import {
  type DirectionInput,
  getDirectionCauses,
  getDirectionFacts,
  isDirectionDue,
} from '../../../../../../../hooks/claude/autonomia/afk/stop/nudge/get-direction-facts.ts';
import type {
  SessionLaunch,
} from '../../../../../../../hooks/claude/autonomia/afk/state/read-session-launches.ts';
import { getRunState } from '../../../../shared/afk/helpers/make-afk-run.ts';

const START = '2026-12-20T10:00:00.000Z';
const STOP = '2026-12-20T10:31:20.000Z';
const STATE = getRunState('/project', 'session', START);
const ANSWER = 'Answer with one direction row now: `record direction --stand "<where the run '
  + 'stands against each goal>" --spent "<the minutes since your last row, or since the '
  + 'handover, on each goal and on what>" --drift "<the drift, or none>" --next "<what changes '
  + 'next>" '
  + '--previous "<whether the change your last row promised happened>"`, leaving out '
  + '--previous for the first row, then go on with the work.';
const NO_PLAN: DirectionInput = {
  time: STOP,
  companion: '',
  state: STATE,
  rows: [],
  plan: undefined,
  work: undefined,
  launches: [],
  results: { kind: 'absent' },
};

test('is due 30 minutes after the start, or after the last direction check row', () => {
  const check = getStoredRow(1, 'check', { scope: 'direction', time: '2026-12-20T10:40:00.000Z' });
  const ready = getStoredRow(2, 'check', { scope: 'ready', time: '2026-12-20T11:30:00.000Z' });

  assert.deepEqual([
    isDirectionDue([], START, '2026-12-20T10:29:59.999Z'),
    isDirectionDue([], START, '2026-12-20T10:30:00.000Z'),
    isDirectionDue([check, ready], START, '2026-12-20T11:09:59.000Z'),
    isDirectionDue([check, ready], START, '2026-12-20T11:10:00.000Z'),
  ], [false, true, false, true]);
});

test('gives the facts of a run with no plan, no row and no check', () => {
  const facts = getDirectionFacts(NO_PLAN);

  assert.deepEqual(facts, {
    reason: [
      'the afk run\'s direction check at 2026-12-20T10:31Z, every 30 minutes: compare where '
        + 'the run stands with the goals of the handover in finish.json.',
      '- Time left: 11 h 28 min of 12 h.',
      '- Finish items: no finish check has run.',
      '- Plan: none, so no ready work is computed.',
      '- Launches since the last check: 0 for building, 0 plan reviews.',
      '- Finish list revisions since the last check: 0; without a verdict: none.',
      ANSWER,
    ].join('\n'),
    notice: 'afk direction check at 2026-12-20T10:31Z: no finish check has run.',
    done: [],
    ready: [],
  });
});

test('gives the plan rows done since the last check, the ready rows and the finish counts', () => {
  const plan = {
    kind: 'slices',
    rows: [
      getRow('S1', 'S01', 'done'),
      getRow('S2', 'S02', 'done'),
      getRow('S3', 'S03', 'open'),
      getRow('S4', 'S04', 'open'),
    ],
  } as const;
  const rows = [
    getStoredRow(1, 'check', {
      scope: 'direction',
      done: ['S1'],
      ready: [],
      time: '2026-12-20T10:00:30.000Z',
    }),
  ];
  const facts = getDirectionFacts({
    ...NO_PLAN,
    time: '2026-12-20T10:45:00.000Z',
    rows,
    plan,
    work: { kind: 'read', done: plan.rows.slice(0, 2), ready: plan.rows.slice(3) },
    results: {
      kind: 'read',
      value: {
        checkedAt: '2026-12-20T10:20:59.000Z',
        stamp: 's',
        items: [{ id: 'F1', outcome: 'pass' }, { id: 'F2', outcome: 'fail' }],
      },
    },
  });

  assert.deepEqual(getLines(facts.reason).slice(2, 5), [
    '- Finish items: 1 pass, 1 fail of 2 finish items at the last finish check, '
      + '2026-12-20T10:20Z.',
    '- Plan rows done since the last check: S02; done in all: 2 of 4.',
    '- Ready and not started: S04.',
  ]);
  assert.equal(facts.notice, 'afk direction check at 2026-12-20T10:45Z: 1 pass, 1 fail of 2 '
    + 'finish items; 2 of 4 plan rows done; 1 ready and not started.');
  assert.deepEqual([facts.done, facts.ready], [['S01', 'S02'], ['S04']]);
});

test('names the rows done before the first check as done so far, not since a check', () => {
  const plan = {
    kind: 'slices',
    rows: [getRow('S1', 'S01', 'done'), getRow('S2', 'S02', 'open')],
  } as const;
  const facts = getDirectionFacts({ ...NO_PLAN, plan, work: { kind: 'untold' } });

  assert.ok(getLines(facts.reason)
    .includes('- Plan rows done so far, at the first check: S01; done in all: 1 of 2.'));
  assert.ok(!facts.reason.includes('done since the last check'));
  assert.deepEqual(facts.done, ['S01']);
});

test('says ready work is not computed when no launch names a plan row', () => {
  const plan = { kind: 'master', rows: [getRow('SP1', 'SP1', 'open')] } as const;
  const facts = getDirectionFacts({ ...NO_PLAN, plan, work: { kind: 'untold' } });

  assert.ok(getLines(facts.reason).includes('- Ready and not started: not computed, since no '
    + 'launch since the handover names a plan row.'));
  assert.equal(facts.notice, 'afk direction check at 2026-12-20T10:31Z: no finish check has '
    + 'run; 0 of 1 plan rows done; ready work not computed.');
  assert.deepEqual(facts.ready, []);
});

test('names the promise of the last direction row on one line', () => {
  const rows = [
    getStoredRow(1, 'direction', { next: 'build S2', time: '2026-12-20T10:01:00.000Z' }),
    getStoredRow(2, 'direction', { next: 'land S3\nthen S4', time: '2026-12-20T10:12:00.000Z' }),
  ];

  assert.equal(
    getLines(getDirectionFacts({ ...NO_PLAN, rows }).reason)[1],
    '- Your last direction row, at 2026-12-20T10:12Z, promised: land S3 then S4.',
  );
});

test('counts top-level building and plan review launches since the last check', () => {
  const rows = [
    getStoredRow(1, 'check', { scope: 'direction', time: '2026-12-20T10:10:00.000Z' }),
  ];
  const launches = [
    getLaunch('orchestra:finisher', '2026-12-20T10:05:00.000Z'),
    getLaunch('orchestra:finisher', '2026-12-20T10:15:00.000Z'),
    getLaunch('orchestra:builder', '2026-12-20T10:16:00.000Z'),
    getLaunch('orchestra:codex', '2026-12-20T10:16:00.000Z', ['S3']),
    getLaunch('orchestra:codex', '2026-12-20T10:16:00.000Z'),
    getLaunch('orchestra:codex', '2026-12-20T10:16:00.000Z', ['SP2']),
    getLaunch('orchestra:plan-reviewer', '2026-12-20T10:17:00.000Z'),
    getLaunch('orchestra:diff-reviewer', '2026-12-20T10:18:00.000Z', ['F1']),
    { ...getLaunch('orchestra:builder', '2026-12-20T10:19:00.000Z'), isNested: true },
  ];

  assert.ok(getLines(getDirectionFacts({ ...NO_PLAN, rows, launches }).reason)
    .includes('- Launches since the last check: 3 for building, 1 plan reviews.'));
});

test('counts a launch at the time of a check in that check\'s interval alone', () => {
  const at = '2026-12-20T10:30:00.000Z';
  const launches = [getLaunch('orchestra:finisher', START), getLaunch('orchestra:finisher', at)];
  const first = getDirectionFacts({ ...NO_PLAN, time: at, launches });
  const rows = [getStoredRow(1, 'check', { scope: 'direction', time: at })];
  const later = '2026-12-20T11:00:00.000Z';
  const second = getDirectionFacts({ ...NO_PLAN, time: later, rows, launches });

  assert.deepEqual(
    [first, second].map(({ reason }) => getLines(reason)
      .find((line) => line.startsWith('- Launches since the last check: '))),
    [
      '- Launches since the last check: 2 for building, 0 plan reviews.',
      '- Launches since the last check: 0 for building, 0 plan reviews.',
    ],
  );
});

test('counts the plan reviews after each plan\'s first, top-level alone', () => {
  const at = '2026-12-20T10:05:00.000Z';
  const review = (tags: readonly string[]): SessionLaunch =>
    getLaunch('orchestra:plan-reviewer', at, tags);
  const launches = [
    review([]),
    review(['S3']),
    review(['SP02', 'S1']),
    review(['SP2']),
    review(['SP3']),
    { ...review([]), isNested: true },
  ];

  assert.ok(getLines(getDirectionFacts({ ...NO_PLAN, launches }).reason)
    .includes('- Repeat plan reviews since the handover: 2, of the run\'s plan, SP2.'));
  assert.ok(!getDirectionFacts({ ...NO_PLAN, launches: [review([])] }).reason
    .includes('Repeat plan reviews'));
});

test('counts the revisions since the last check and the list reviews without a verdict', () => {
  const rows = [
    getStoredRow(1, 'judge', { item: 'R0', hash: 'h0' }),
    getStoredRow(2, 'verdict', { item: 'R0', hash: 'h0', verdict: 'REWORK' }),
    getStoredRow(3, 'revision', { hash: 'h0' }),
    getStoredRow(4, 'check', { scope: 'direction', time: '2026-12-20T10:00:10.000Z' }),
    getStoredRow(5, 'revision', { hash: 'h1' }),
    getStoredRow(6, 'judge', { item: 'R1', hash: 'h1' }),
    getStoredRow(7, 'revision', { hash: 'h2' }),
    getStoredRow(8, 'judge', { item: 'R2', hash: 'h2' }),
    getStoredRow(9, 'verdict', { item: 'R2', hash: 'old', verdict: 'APPROVE' }),
    getStoredRow(10, 'judge', { item: 'F1', hash: 'f' }),
  ];

  assert.ok(getLines(getDirectionFacts({ ...NO_PLAN, rows }).reason)
    .includes('- Finish list revisions since the last check: 2; without a verdict: R1, R2.'));
});

test('names a verdict and a revision written after the last check\'s read, before its row', () => {
  // The last check read up to row 2; rows 3 and 4 came before its own row 5.
  const rows = [
    getStoredRow(1, 'revision', { hash: 'h0' }),
    getStoredRow(2, 'judge', { item: 'D1', hash: 'd' }),
    getStoredRow(3, 'verdict', { item: 'D1', hash: 'd', verdict: 'REWORK' }),
    getStoredRow(4, 'revision', { hash: 'h1' }),
    getStoredRow(5, 'check', { scope: 'direction', done: [], ready: [], read: 2 }),
  ];
  const lines = getLines(getDirectionFacts({ ...NO_PLAN, rows }).reason);

  assert.equal(lines[1], '- Direction review D1: REWORK; answer it in your row.');
  assert.ok(lines.includes('- Finish list revisions since the last check: 1; without a '
    + 'verdict: none.'));
  assert.deepEqual(getDirectionCauses({ ...NO_PLAN, rows }), ['revised']);
});

test('reads a check row of an older version, with no read row, as read up to itself', () => {
  const rows = [
    getStoredRow(1, 'revision', { hash: 'h0' }),
    getStoredRow(2, 'judge', { item: 'D1', hash: 'd' }),
    getStoredRow(3, 'verdict', { item: 'D1', hash: 'd', verdict: 'REWORK' }),
    getStoredRow(4, 'revision', { hash: 'h1' }),
    getStoredRow(5, 'check', { scope: 'direction', done: [], ready: [] }),
  ];
  const lines = getLines(getDirectionFacts({ ...NO_PLAN, rows }).reason);

  assert.ok(!lines.some((line) => line.startsWith('- Direction review D1:')));
  assert.ok(lines.includes('- Finish list revisions since the last check: 0; without a '
    + 'verdict: none.'));
  assert.deepEqual(getDirectionCauses({ ...NO_PLAN, rows }), []);
});

test('finds idle work from the second check on, never at the first', () => {
  const plan = {
    kind: 'slices',
    rows: [getRow('S1', 'S01', 'done'), getRow('S2', 'S02', 'open')],
  } as const;
  const work = { kind: 'read', done: plan.rows.slice(0, 1), ready: plan.rows.slice(1) } as const;
  const check = (done: readonly string[]): StoredRow =>
    getStoredRow(1, 'check', { scope: 'direction', done, ready: [] });

  assert.deepEqual([
    getDirectionCauses({ ...NO_PLAN, plan, work }),
    getDirectionCauses({ ...NO_PLAN, plan, work, rows: [check(['S01'])] }),
    getDirectionCauses({ ...NO_PLAN, plan, work, rows: [check([])] }),
    getDirectionCauses({ ...NO_PLAN, plan, work: { ...work, ready: [] }, rows: [check(['S01'])] }),
  ], [[], ['idle'], [], []]);
});

test('finds a plan reviewed twice while work is ready, and a revision after revision 0', () => {
  const plan = { kind: 'slices', rows: [getRow('S1', 'S01', 'open')] } as const;
  const work = { kind: 'read', done: [], ready: plan.rows } as const;
  const launches = [
    getLaunch('orchestra:plan-reviewer', START),
    getLaunch('orchestra:plan-reviewer', START),
  ];
  const revision = (n: number): StoredRow =>
    getStoredRow(n, 'revision', { hash: `h${ String(n) }` });

  assert.deepEqual([
    getDirectionCauses({ ...NO_PLAN, plan, work, launches }),
    getDirectionCauses({ ...NO_PLAN, plan, work: { ...work, ready: [] }, launches }),
    getDirectionCauses({ ...NO_PLAN, rows: [revision(1)] }),
    getDirectionCauses({ ...NO_PLAN, rows: [revision(1), revision(2)] }),
    getDirectionCauses({
      ...NO_PLAN,
      rows: [revision(1), revision(2), getStoredRow(3, 'check', { scope: 'direction' })],
    }),
  ], [['review-heavy'], [], [], ['revised'], []]);
});

function getLines(reason: string): string[] {
  return reason.split('\n');
}

function getStoredRow(n: number, kind: string, fields: object): StoredRow {
  return { n, kind, fields: { n, kind, time: START, ...fields } };
}

function getRow(id: string, label: string, state: PlanRow['state']): PlanRow {
  return { id, label, waitsFor: [], files: [`${ id }.ts`], state };
}

function getLaunch(agentType: string, time: string, tags: readonly string[] = []): SessionLaunch {
  return { time, agentType, tags, isNested: false };
}
