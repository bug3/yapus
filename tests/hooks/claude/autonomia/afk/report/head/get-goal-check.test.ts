import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  getGoalCheck,
  getHeadGoals,
} from '../../../../../../../hooks/claude/autonomia/afk/report/head/get-goal-check.ts';
import type {
  StoredRow,
} from '../../../../../../../hooks/claude/shared/afk/record/read-run-rows.ts';
import { hashText } from '../../../../../../../hooks/shared/files/hash-text.ts';

const GOALS = [{ id: 'G1', text: 'the help names the new option' }];
// finish.json beside a record of an older version, whose revisions keep no
// list, so the check never compares its text.
const OLDER_FILE = { goals: GOALS, text: 'an older finish.json' };
const NO_FILE = { goals: undefined, text: undefined };
// Revision 0 with F1 and F2, and revision 1, which removes F2.
const LIST_0 = toList(GOALS, ['F1', 'F2']);
const LIST_1 = toList(GOALS, ['F1']);
const LAST = { goals: GOALS, text: LIST_1 };
// The goals of an edit record revise never recorded or refused.
const EDITED_GOALS = [{ id: 'G1', text: 'the help exists' }];
const REVISION_0 = { kind: 'revision', hash: 'h0', reason: 'the finish list at the handover' };
const REVISION_1 = { kind: 'revision', hash: 'h1', reason: 'F3 checks the help' };
const JUDGE_R1 = { kind: 'judge', item: 'R1', diff: 'judge/R1.diff', hash: 'h1' };

test('names no goal as the one cause for a list without goals or with none', () => {
  const rows = toRows([verdict('R0', 'APPROVE', 'h0'), REVISION_0]);

  assert.deepEqual(
    [getGoalCheck(NO_FILE, rows), getGoalCheck({ ...NO_FILE, goals: [] }, rows)],
    [
      { kind: 'unverified', causes: ['finish.json names no goal'] },
      { kind: 'unverified', causes: ['finish.json names no goal'] },
    ],
  );
});

test('verifies the goals when the start check approved revision 0', () => {
  const rows = toRows([verdict('R0', 'APPROVE', 'h0'), REVISION_0]);

  assert.deepEqual(getGoalCheck(OLDER_FILE, rows), { kind: 'verified', last: 'R0' });
});

test('names a start check without a verdict', () => {
  assert.deepEqual(getGoalCheck(OLDER_FILE, toRows([REVISION_0])), {
    kind: 'unverified',
    causes: ['no start check R0 has a verdict'],
  });
});

test('names the REWORK of the start check when it is the last verdict on R0', () => {
  const rows = toRows([verdict('R0', 'APPROVE', 'h0'), verdict('R0', 'REWORK', 'h0'), REVISION_0]);

  assert.deepEqual(getGoalCheck(OLDER_FILE, rows), {
    kind: 'unverified',
    causes: ['the start check R0 found a goal the list can pass without (REWORK)'],
  });
});

test('names a revision 0 other than the list the start check approved, or none', () => {
  const approved = verdict('R0', 'APPROVE', 'h-before');

  assert.deepEqual(
    [
      getGoalCheck(OLDER_FILE, toRows([approved, REVISION_0])),
      getGoalCheck(OLDER_FILE, toRows([approved])),
    ],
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

  assert.deepEqual(getGoalCheck(OLDER_FILE, rows), {
    kind: 'unverified',
    causes: ['revision R1 has no verdict'],
  });
});

test('counts no verdict on a judge row whose hash is not its revision\'s', () => {
  const rows = toRows([
    verdict('R0', 'APPROVE', 'h0'),
    REVISION_0,
    REVISION_1,
    { ...JUDGE_R1, hash: 'h-other' },
    verdict('R1', 'APPROVE', 'h-other'),
  ]);

  assert.deepEqual(getGoalCheck(OLDER_FILE, rows), {
    kind: 'unverified',
    causes: ['revision R1 has no verdict'],
  });
});

test('names a review whose last answer is neither APPROVE nor REWORK', () => {
  const start = toRows([
    judge('R0', LIST_0),
    verdict('R0', 'UNKNOWN', hashText(LIST_0)),
    revision(LIST_0),
  ]);
  const first = { goals: GOALS, text: LIST_0 };
  const later = toRows([
    judge('R0', LIST_0),
    verdict('R0', 'APPROVE', hashText(LIST_0)),
    revision(LIST_0),
    revision(LIST_1),
    judge('R1', LIST_1),
    verdict('R1', 'APPROVE', hashText(LIST_1)),
    verdict('R1', 'approved', hashText(LIST_1)),
  ]);

  assert.deepEqual([getGoalCheck(first, start), getGoalCheck(LAST, later)], [
    {
      kind: 'unverified',
      causes: ['the start check R0 returned "UNKNOWN", which is neither APPROVE nor REWORK'],
    },
    {
      kind: 'unverified',
      causes: ['revision R1\'s review returned "approved", which is neither APPROVE nor REWORK'],
    },
  ]);
});

test('names a revision that removes an item and has no judge row as without a verdict', () => {
  // Writing judge/R1.diff failed, so record revise wrote no judge row of R1.
  const rows = toRows([
    judge('R0', LIST_0),
    verdict('R0', 'APPROVE', hashText(LIST_0)),
    revision(LIST_0),
    revision(LIST_1),
  ]);

  assert.deepEqual(getGoalCheck(LAST, rows), {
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

  assert.deepEqual(getGoalCheck(OLDER_FILE, rows), {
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

  assert.deepEqual(getGoalCheck(OLDER_FILE, rows), { kind: 'verified', last: 'R1' });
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

  assert.deepEqual(getGoalCheck(OLDER_FILE, rows), {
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

  assert.deepEqual(getGoalCheck(OLDER_FILE, rows), {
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
    [getGoalCheck(OLDER_FILE, approvedThenReworked), getGoalCheck(OLDER_FILE, reworkedThenAdded)],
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

  assert.deepEqual(getGoalCheck(OLDER_FILE, rows), { kind: 'verified', last: 'R0' });
});

test('keeps the goals unverified when the start check R0 was asked and holds no verdict', () => {
  const rows = toRows([
    { kind: 'judge', item: 'R0', diff: 'judge/R0.diff', hash: 'h0' },
    REVISION_0,
  ]);

  assert.deepEqual(getGoalCheck(OLDER_FILE, rows), {
    kind: 'unverified',
    causes: ['no start check R0 has a verdict'],
  });
});

test('keeps revision 0\'s goals unverified when finish.json is edited with no revision', () => {
  const edited = toFile(EDITED_GOALS, ['F1']);
  const rows = toRows([
    judge('R0', LIST_0),
    verdict('R0', 'APPROVE', hashText(LIST_0)),
    revision(LIST_0),
  ]);

  assert.deepEqual(
    [getHeadGoals(edited, rows), getGoalCheck(edited, rows)],
    [GOALS, { kind: 'unverified', causes: ['finish.json differs from its last revision'] }],
  );
});

test('keeps the goals unverified when a refused revision is left in finish.json', () => {
  // record revise refused the list that changes the goals, so it wrote no row.
  const refused = toFile(EDITED_GOALS, ['F1', 'F2']);
  const rows = toRows([
    judge('R0', LIST_0),
    verdict('R0', 'APPROVE', hashText(LIST_0)),
    revision(LIST_0),
    revision(LIST_1),
    judge('R1', LIST_1),
    verdict('R1', 'APPROVE', hashText(LIST_1)),
  ]);

  assert.deepEqual(
    [getHeadGoals(refused, rows), getGoalCheck(refused, rows)],
    [GOALS, { kind: 'unverified', causes: ['finish.json differs from its last revision'] }],
  );
});

test('verifies revision 0\'s goals when finish.json is the reviewed last revision', () => {
  const rows = toRows([
    judge('R0', LIST_0),
    verdict('R0', 'APPROVE', hashText(LIST_0)),
    revision(LIST_0),
    revision(LIST_1),
    judge('R1', LIST_1),
    verdict('R1', 'APPROVE', hashText(LIST_1)),
  ]);

  assert.deepEqual(
    [getHeadGoals(LAST, rows), getGoalCheck(LAST, rows)],
    [GOALS, { kind: 'verified', last: 'R1' }],
  );
});

test('takes the goals of finish.json and compares no text in a record of an older version', () => {
  const rows = toRows([verdict('R0', 'APPROVE', 'h0'), REVISION_0]);
  const file = { goals: [{ id: 'G1', text: 'the help exists' }], text: 'edited' };

  assert.deepEqual(
    [getHeadGoals(file, rows), getGoalCheck(file, rows)],
    [file.goals, { kind: 'verified', last: 'R0' }],
  );
});

test('takes the goals and the start check\'s list from the first kept list with goals', () => {
  // Revision 0 of an older version keeps no list; revision 2 changed G1, as
  // an older record revise let it.
  const changed = toList(EDITED_GOALS, ['F1', 'F2']);
  const rows = toRows([
    REVISION_0,
    judge('R0', LIST_0),
    verdict('R0', 'APPROVE', hashText(LIST_0)),
    revision(LIST_0),
    revision(changed),
  ]);
  const file = { goals: EDITED_GOALS, text: changed };

  assert.deepEqual(
    [getHeadGoals(file, rows), getGoalCheck(file, rows)],
    [GOALS, { kind: 'verified', last: 'R0' }],
  );
});

test('names finish.json as differing from its last revision after an older revision 0', () => {
  const rows = toRows([
    REVISION_0,
    judge('R0', LIST_0),
    verdict('R0', 'APPROVE', hashText(LIST_0)),
    revision(LIST_0),
  ]);

  assert.deepEqual(getGoalCheck(toFile(EDITED_GOALS, ['F1']), rows), {
    kind: 'unverified',
    causes: ['finish.json differs from its last revision'],
  });
});

test('names finish.json as differing from its last revision when it cannot be read', () => {
  const rows = toRows([
    judge('R0', LIST_0),
    verdict('R0', 'APPROVE', hashText(LIST_0)),
    revision(LIST_0),
  ]);

  assert.deepEqual([getHeadGoals(NO_FILE, rows), getGoalCheck(NO_FILE, rows)], [
    GOALS,
    { kind: 'unverified', causes: ['finish.json differs from its last revision'] },
  ]);
});

test('names the edit, not a missing goal, when goals are added to a list without any', () => {
  const rows = toRows([revision(toList([], ['F1']))]);
  const added = toFile(EDITED_GOALS, ['F1']);
  const unchanged = { goals: [], text: toList([], ['F1']) };
  const edited = { goals: [], text: toList([], ['F1', 'F2']) };

  assert.deepEqual(
    [
      getHeadGoals(added, rows),
      getGoalCheck(added, rows),
      getGoalCheck(unchanged, rows),
      getGoalCheck(edited, rows),
    ],
    [
      [],
      { kind: 'unverified', causes: ['finish.json differs from its last revision'] },
      { kind: 'unverified', causes: ['finish.json names no goal'] },
      {
        kind: 'unverified',
        causes: ['finish.json names no goal', 'finish.json differs from its last revision'],
      },
    ],
  );
});

function verdict(item: string, word: string, hash: string): Readonly<Record<string, unknown>> {
  return { kind: 'verdict', item, verdict: word, hash, agentId: 'a' };
}

// A finish.json text with the goals and a passing command item for each id.
function toList(goals: readonly object[], ids: readonly string[]): string {
  const items = ids.map((id) => ({ id, text: id, check: { kind: 'command', command: 'true' } }));

  return `${ JSON.stringify({ goals, items, fences: [] }, undefined, 2) }\n`;
}

// finish.json as the report reads it, with the goals and an item for each id.
function toFile(
  goals: typeof GOALS,
  ids: readonly string[],
): { goals: typeof GOALS; text: string } {
  return { goals, text: toList(goals, ids) };
}

// A revision row as record revise writes it, keeping the list it hashes.
function revision(list: string): Readonly<Record<string, unknown>> {
  return { kind: 'revision', hash: hashText(list), reason: 'r', list };
}

// A judge row of a review of the list, holding the list's hash.
function judge(item: string, list: string): Readonly<Record<string, unknown>> {
  return { kind: 'judge', item, diff: `judge/${ item }.diff`, hash: hashText(list) };
}

// The rows as readRunRows keeps them, numbered from 1 in the given order.
function toRows(rows: readonly Readonly<Record<string, unknown>>[]): StoredRow[] {
  return rows.map((fields, index) => ({
    n: index + 1,
    kind: String(fields.kind),
    fields: { n: index + 1, time: 't', ...fields },
  }));
}
