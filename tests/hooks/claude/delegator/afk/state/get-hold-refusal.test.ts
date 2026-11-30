import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  getHoldRefusal,
  type RecordedRow,
} from '../../../../../../hooks/claude/delegator/afk/state/get-hold-refusal.ts';

const ROWS: readonly RecordedRow[] = [
  row(1, 'skip', { guard: 'others', command: 'git push' }),
  row(2, 'refuse', { guard: 'no-backup', cause: 'size', command: 'rm -rf big' }),
  row(3, 'refuse', { guard: 'no-backup', cause: 'critical-path', command: 'rm -rf ~' }),
  row(4, 'refuse', { guard: 'no-backup', cause: 'not-literal', command: 'rm "$X"' }),
  row(5, 'refuse', { guard: 'no-backup', cause: 'extract-target', command: 'tar -x' }),
  row(6, 'decision', { subject: 's', choice: 'c' }),
];

test('lets a skip or a size refusal hold an item', () => {
  assert.equal(getHoldRefusal(1, ROWS), undefined);
  assert.equal(getHoldRefusal(2, ROWS), undefined);
});

test('refuses a refusal whose cause names a retry', () => {
  const reason = ' is a refusal whose reason names a retry; retry the step as it says';

  assert.equal(getHoldRefusal(3, ROWS), `row 3${ reason }`);
  assert.equal(getHoldRefusal(4, ROWS), `row 4${ reason }`);
  assert.equal(getHoldRefusal(5, ROWS), `row 5${ reason }`);
});

test('refuses a row of another kind or a missing row', () => {
  assert.equal(
    getHoldRefusal(6, ROWS),
    'row 6 is a decision row; hold an item only on a skip or refuse row',
  );
  assert.equal(
    getHoldRefusal(9, ROWS),
    "row 9 does not exist; hold an item only on a guard's skip or refuse row",
  );
});

function row(n: number, kind: string, fields: Readonly<Record<string, unknown>>): RecordedRow {
  return { n, kind, fields: { n, kind, ...fields } };
}
