import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  getMonthFile,
  MONTH_FILE_NAME,
} from '../../../../../../hooks/claude/delegator/decisions/store/get-month-file.ts';

test('names the month of the time and its file in the directory', () => {
  assert.deepEqual(getMonthFile('/record', '2026-12-01T08:28:32.348Z'), {
    month: '2026-12',
    path: '/record/2026-12.jsonl',
  });
});

test('takes the UTC month of a time with an offset', () => {
  assert.deepEqual(getMonthFile('/record', '2026-12-01T01:00:00+03:00'), {
    month: '2026-11',
    path: '/record/2026-11.jsonl',
  });
});

test('throws on a time Date cannot read', () => {
  assert.throws(() => getMonthFile('/record', 'Dec 41 2026'), RangeError);
});

test('takes a month file name and leaves out the ignore and lock files', () => {
  assert.deepEqual(
    ['2026-12.jsonl', '.gitignore', '2026-12.jsonl.lock', 'decisions_2026-12.jsonl']
      .map((name) => MONTH_FILE_NAME.test(name)),
    [true, false, false, false],
  );
});
