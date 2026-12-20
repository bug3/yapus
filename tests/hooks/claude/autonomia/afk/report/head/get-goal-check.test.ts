import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  getGoalCheck,
} from '../../../../../../../hooks/claude/autonomia/afk/report/head/get-goal-check.ts';
import type {
  StoredRow,
} from '../../../../../../../hooks/claude/shared/afk/record/read-run-rows.ts';

const GOALS = [{ id: 'G1', text: 'the help names the new option' }];
const REVISION_0 = { kind: 'revision', hash: 'h0', reason: 'the finish list at the handover' };
const REVISION_1 = { kind: 'revision', hash: 'h1', reason: 'F3 checks the help' };
const JUDGE_R1 = { kind: 'judge', item: 'R1', diff: 'judge/R1.diff', hash: 'h1' };

test('names no goal as the one cause for a list without goals or with none', () => {
  const rows = toRows([verdict('R0', 'APPROVE', 'h0'), REVISION_0]);

  assert.deepEqual(
    [getGoalCheck(undefined, rows), getGoalCheck([], rows)],
    [
      { kind: 'unverified', causes: ['finish.json names no goal'] },
      { kind: 'unverified', causes: ['finish.json names no goal'] },
    ],
  );
});

test('verifies the goals when the start check approved revision 0', () => {
  const rows = toRows([verdict('R0', 'APPROVE', 'h0'), REVISION_0]);

  assert.deepEqual(getGoalCheck(GOALS, rows), { kind: 'verified', last: 'R0' });
});

test('names a start check without a verdict', () => {
  assert.deepEqual(getGoalCheck(GOALS, toRows([REVISION_0])), {
    kind: 'unverified',
    causes: ['no start check R0 has a verdict'],
  });
});

test('names the REWORK of the start check when it is the last verdict on R0', () => {
  const rows = toRows([verdict('R0', 'APPROVE', 'h0'), verdict('R0', 'REWORK', 'h0'), REVISION_0]);

  assert.deepEqual(getGoalCheck(GOALS, rows), {
    kind: 'unverified',
    causes: ['the start check R0 found a goal the list can pass without (REWORK)'],
  });
});

test('names a revision 0 other than the list the start check approved, or none', () => {
  const approved = verdict('R0', 'APPROVE', 'h-before');

  assert.deepEqual(
    [getGoalCheck(GOALS, toRows([approved, REVISION_0])), getGoalCheck(GOALS, toRows([approved]))],
    [
      {
        kind: 'unverified',
        causes: ['revision 0 is not the list the start check R0 approved'],
      },
      {
        kind: 'unverified',
        causes: ['revision 0 is not the list the start check R0 approved'],
      },
    ],
  );
});

test('names a reviewed revision without a verdict on its judge row\'s hash', () => {
  const rows = toRows([
    verdict('R0', 'APPROVE', 'h0'),
    REVISION_0,
    REVISION_1,
    JUDGE_R1,
    verdict('R1', 'APPROVE', 'h-other'),
  ]);

  assert.deepEqual(getGoalCheck(GOALS, rows), {
    kind: 'unverified',
    causes: ['revision R1 has no verdict'],
  });
});

test('names the REWORK of the last reviewed revision', () => {
  const rows = toRows([
    verdict('R0', 'APPROVE', 'h0'),
    REVISION_0,
    REVISION_1,
    JUDGE_R1,
    verdict('R1', 'REWORK', 'h1'),
  ]);

  assert.deepEqual(getGoalCheck(GOALS, rows), {
    kind: 'unverified',
    causes: ['revision R1\'s review found a goal the list can pass without (REWORK)'],
  });
});

test('replaces an earlier REWORK with a later APPROVE of the list as it then stands', () => {
  const rows = toRows([
    verdict('R0', 'REWORK', 'h-before'),
    REVISION_0,
    REVISION_1,
    JUDGE_R1,
    verdict('R1', 'APPROVE', 'h1'),
  ]);

  assert.deepEqual(getGoalCheck(GOALS, rows), { kind: 'verified', last: 'R1' });
});

test('reviews only a revision with a judge row and keeps every cause', () => {
  const revision2 = { kind: 'revision', hash: 'h2', reason: 'F4 added' };
  const rows = toRows([
    REVISION_0,
    REVISION_1,
    JUDGE_R1,
    revision2,
    { kind: 'judge', item: 'R3', diff: 'judge/R3.diff', hash: 'h3' },
  ]);

  assert.deepEqual(getGoalCheck(GOALS, rows), {
    kind: 'unverified',
    causes: ['no start check R0 has a verdict', 'revision R1 has no verdict'],
  });
});

test('keeps the goals unverified when a review was asked for a revision with no verdict', () => {
  const judge2 = { kind: 'judge', item: 'R2', diff: 'judge/R2.diff', hash: 'h2' };
  const rows = toRows([
    verdict('R0', 'APPROVE', 'h0'),
    REVISION_0,
    REVISION_1,
    JUDGE_R1,
    verdict('R1', 'APPROVE', 'h1'),
    { kind: 'revision', hash: 'h2', reason: 'F3 checks less' },
    judge2,
  ]);

  assert.deepEqual(getGoalCheck(GOALS, rows), {
    kind: 'unverified',
    causes: ['revision R2 has no verdict'],
  });
});

test('keeps a REWORK that no later APPROVE of the list as it then stands replaced', () => {
  const approvedThenReworked = toRows([
    verdict('R0', 'APPROVE', 'h0'),
    REVISION_0,
    REVISION_1,
    JUDGE_R1,
    verdict('R1', 'APPROVE', 'h1'),
    verdict('R1', 'REWORK', 'h1'),
  ]);
  // A revision that only adds is not reviewed, so it replaces no REWORK.
  const reworkedThenAdded = toRows([
    verdict('R0', 'APPROVE', 'h0'),
    REVISION_0,
    REVISION_1,
    JUDGE_R1,
    verdict('R1', 'REWORK', 'h1'),
    { kind: 'revision', hash: 'h2', reason: 'F4 added' },
  ]);
  const rework = {
    kind: 'unverified',
    causes: ['revision R1\'s review found a goal the list can pass without (REWORK)'],
  };

  assert.deepEqual(
    [getGoalCheck(GOALS, approvedThenReworked), getGoalCheck(GOALS, reworkedThenAdded)],
    [rework, rework],
  );
});

test('asks no review of a revision that only adds and follows no REWORK', () => {
  // D5 and D6: record revise asks for no R<k> then, so no judge row exists.
  const rows = toRows([
    verdict('R0', 'APPROVE', 'h0'),
    REVISION_0,
    { kind: 'revision', hash: 'h1', reason: 'F4 added' },
  ]);

  assert.deepEqual(getGoalCheck(GOALS, rows), { kind: 'verified', last: 'R0' });
});

test('keeps the goals unverified when the start check R0 was asked and holds no verdict', () => {
  const rows = toRows([
    { kind: 'judge', item: 'R0', diff: 'judge/R0.diff', hash: 'h0' },
    REVISION_0,
  ]);

  assert.deepEqual(getGoalCheck(GOALS, rows), {
    kind: 'unverified',
    causes: ['no start check R0 has a verdict'],
  });
});

function verdict(item: string, word: string, hash: string): Readonly<Record<string, unknown>> {
  return { kind: 'verdict', item, verdict: word, hash, agentId: 'a' };
}

// The rows as readRunRows keeps them, numbered from 1 in the given order.
function toRows(rows: readonly Readonly<Record<string, unknown>>[]): StoredRow[] {
  return rows.map((fields, index) => ({
    n: index + 1,
    kind: String(fields.kind),
    fields: { n: index + 1, time: 't', ...fields },
  }));
}
