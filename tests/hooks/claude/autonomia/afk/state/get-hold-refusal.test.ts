import assert from 'node:assert/strict';
import { test } from 'node:test';
import type {
  FinishItem,
} from '../../../../../../hooks/shared/afk/finish-limits.ts';
import {
  getHoldRefusal,
  type HeldItem,
  type RecordedRow,
} from '../../../../../../hooks/claude/autonomia/afk/state/get-hold-refusal.ts';

const PUSH = 'git push origin main';
const ITEM: FinishItem = {
  id: 'F1',
  text: 'the branch is on the remote',
  check: { kind: 'command', command: PUSH, limitSeconds: 60 },
};
const HELD: HeldItem = { item: ITEM, isGuarded: true };
const ROWS: readonly RecordedRow[] = [
  row(1, 'skip', { guard: 'others', command: PUSH }),
  row(2, 'refuse', { guard: 'no-backup', cause: 'size', command: PUSH }),
  row(3, 'refuse', { guard: 'no-backup', cause: 'critical-path', command: PUSH }),
  row(4, 'refuse', { guard: 'no-backup', cause: 'not-literal', command: PUSH }),
  row(5, 'refuse', { guard: 'no-backup', cause: 'extract-target', command: PUSH }),
  row(6, 'decision', { subject: 's', choice: 'c' }),
  row(7, 'skip', { guard: 'others', command: 'git push' }),
  row(8, 'refuse', { guard: 'no-backup', cause: 'size', command: 'git push' }),
];

test('lets a skip or a size refusal of the item\'s own check command hold it', () => {
  assert.equal(getHoldRefusal(HELD, 1, ROWS), undefined);
  assert.equal(getHoldRefusal(HELD, 2, ROWS), undefined);
});

test('holds a key item on the row that masks its key value and on a row of it as called', () => {
  const check = 'ANTHROPIC_API_KEY=sk-1 node a.js';
  const held: HeldItem = {
    item: { ...ITEM, check: { kind: 'command', command: check, limitSeconds: 60 } },
    isGuarded: true,
  };
  const rows = [
    row(1, 'skip', { guard: 'money', command: 'ANTHROPIC_API_KEY=*** node a.js' }),
    row(2, 'skip', { guard: 'money', command: check }),
  ];

  assert.deepEqual(
    [getHoldRefusal(held, 1, rows), getHoldRefusal(held, 2, rows)],
    [undefined, undefined],
  );
});

test('refuses a refusal whose cause names a retry', () => {
  const reason = ' is a refusal whose reason names a retry; retry the step as it says';

  assert.equal(getHoldRefusal(HELD, 3, ROWS), `row 3${ reason }`);
  assert.equal(getHoldRefusal(HELD, 4, ROWS), `row 4${ reason }`);
  assert.equal(getHoldRefusal(HELD, 5, ROWS), `row 5${ reason }`);
});

test('refuses a row of another kind or a missing row', () => {
  assert.equal(
    getHoldRefusal(HELD, 6, ROWS),
    'row 6 is a decision row; hold an item only on a skip or refuse row',
  );
  assert.equal(
    getHoldRefusal(HELD, 9, ROWS),
    "row 9 does not exist; hold an item only on a guard's skip or refuse row",
  );
});

test('refuses a skip or a size refusal of another command than the item\'s check', () => {
  const reason = ' records another command than the check of F1; revise finish.json so that '
    + 'step is the check of F1, run the finish check, then hold it on a row of its check';

  assert.equal(getHoldRefusal(HELD, 7, ROWS), `row 7${ reason }`);
  assert.equal(getHoldRefusal(HELD, 8, ROWS), `row 8${ reason }`);
});

test('refuses to hold an item whose check the guard lets run', () => {
  assert.equal(
    getHoldRefusal({ item: ITEM, isGuarded: false }, 1, ROWS),
    'the guard lets the check of F1 run, and an item is held only while the guard keeps its '
      + 'check from running; repair what makes F1 fail',
  );
});

test('refuses to hold an item that waits for the run\'s time', () => {
  const timed: FinishItem = { id: 'F3', text: 'the time left', check: { kind: 'time-used' } };

  assert.equal(
    getHoldRefusal({ item: timed, isGuarded: true }, 1, ROWS),
    'F3 waits for the run\'s time alone, which no guard keeps from it, so it is never held; go '
      + 'on with its goal',
  );
});

test('refuses to hold a review item on any row', () => {
  const review: FinishItem = {
    id: 'F2',
    text: 'reads well',
    check: { kind: 'review', paths: [] },
  };

  assert.equal(
    getHoldRefusal({ item: review, isGuarded: true }, 1, ROWS),
    'F2 is a review item, which is never held; revise finish.json so the step it cannot pass '
      + 'without is its check, run the finish check, then hold it',
  );
});

function row(n: number, kind: string, fields: Readonly<Record<string, unknown>>): RecordedRow {
  return { n, kind, fields: { n, kind, ...fields } };
}
