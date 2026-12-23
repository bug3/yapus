import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  formatFinishCheck,
} from '../../../../../../hooks/claude/autonomia/afk/finish/format-finish-check.ts';
import {
  finishReasons,
} from '../../../../../../hooks/claude/autonomia/afk/finish/finish-reasons.ts';
import type {
  FinishItem,
  ItemResult,
} from '../../../../../../hooks/shared/afk/finish-limits.ts';

const ITEMS: readonly FinishItem[] = [
  command('F1', 600),
  command('F2', 600),
  command('F3', 600),
  command('F4', 120),
  command('F5', 600),
  command('F6', 600),
  review('F7'),
  review('F8'),
  review('F9'),
  { id: 'F10', text: 'the time left goes to defects', check: { kind: 'time-used' } },
];
const RESULTS: readonly ItemResult[] = [
  { id: 'F1', outcome: 'pass', exitCode: 0, tail: 'all good' },
  { id: 'F2', outcome: 'held', tail: 'skipped' },
  { id: 'F3', outcome: 'fail', exitCode: 1, tail: 'first\nsecond' },
  { id: 'F4', outcome: 'timeout', tail: 'waiting' },
  { id: 'F5', outcome: 'fail' },
  { id: 'F6', outcome: 'guarded', tail: 'git push sends commits off the machine' },
  { id: 'F7', outcome: 'pass' },
  { id: 'F8', outcome: 'fail' },
  { id: 'F9', outcome: 'unjudged' },
  { id: 'F10', outcome: 'fail', tail: '2026-11-30T23:15:00.000Z' },
];

test('prints a line for each item, the tail of a failing command and the count', () => {
  const text = formatFinishCheck({
    kind: 'checked',
    list: { items: ITEMS, fences: [] },
    results: { checkedAt: '2026-11-30T12:00:00.000Z', stamp: 'abc', items: RESULTS },
    isDone: false,
  });

  assert.equal(text, [
    'F1 pass',
    'F2 held',
    'F3 fail, exit 1',
    '    first',
    '    second',
    'F4 timeout, killed after 120 s',
    '    waiting',
    'F5 fail, ended by a signal',
    'F6 guarded, not run: git push sends commits off the machine',
    'F7 pass',
    'F8 fail: the review of its text and diff as they are now asks for rework; repair what it '
      + 'names, then judge it again with record judge F8',
    'F9 unjudged: no review of its text and diff as they are now; judge it with record judge F9',
    'F10 fail: the run has time left for its goal, and the item passes from '
      + '2026-11-30T23:15:00.000Z on; go on with that goal until then',
    '3 of 10 items pass or are held',
    '',
  ].join('\n'));
});

test('prints the reason of an unjudged item beneath its line', () => {
  const reason = 'finish.json names the branch feat/absent, which the repository does not hold; '
    + 'open it, or name the branch the work lands on as "branch", and revise finish.json';
  const text = formatFinishCheck({
    kind: 'checked',
    list: { items: [review('F1')], fences: [] },
    results: {
      checkedAt: '2026-11-30T12:00:00.000Z',
      stamp: 'abc',
      items: [{ id: 'F1', outcome: 'unjudged', tail: reason }],
    },
    isDone: false,
  });

  assert.equal(text, [
    'F1 unjudged: no review of its text and diff as they are now; judge it with record judge F1',
    `    ${ reason }`,
    '0 of 1 items pass or are held',
    '',
  ].join('\n'));
});

test('prints the tail of a reviewer that left no verdict beneath the unjudged line', () => {
  const text = formatFinishCheck({
    kind: 'checked',
    list: { items: [review('F1')], fences: [] },
    results: {
      checkedAt: '2026-11-30T12:00:00.000Z',
      stamp: 'abc',
      items: [{
        id: 'F1',
        outcome: 'unjudged',
        tail: finishReasons.noVerdict({ id: 'F1', row: 2, agentId: 'a7', diff: '/d/F1.diff' }),
      }],
    },
    isDone: false,
  });

  assert.equal(text, [
    'F1 unjudged: no review of its text and diff as they are now; judge it with record judge F1',
    '    row 2 records that reviewer a7 read this diff, and no verdict of it follows; a reviewer '
      + 'still running, one whose return held no readable verdict line and one whose task names '
      + 'several diffs look alike here; once it has returned, name the diff file /d/F1.diff alone '
      + 'to it and ask for its verdict line plain, APPROVE or REWORK first on the line after its '
      + 'status word, or judge F1 again with record judge F1',
    '0 of 1 items pass or are held',
    '',
  ].join('\n'));
});

test('prints an asked item as asked and counts it neither passing nor held', () => {
  const text = formatFinishCheck({
    kind: 'checked',
    list: { items: [command('F1', 600), command('F2', 600)], fences: [] },
    results: {
      checkedAt: '2026-11-30T12:00:00.000Z',
      stamp: 'abc',
      items: [
        { id: 'F1', outcome: 'asked', exitCode: 1, tail: 'broken' },
        { id: 'F2', outcome: 'pass', exitCode: 0 },
      ],
    },
    isDone: false,
  });

  assert.equal(text, ['F1 asked', 'F2 pass', '1 of 2 items pass or are held', ''].join('\n'));
});

function command(id: string, limitSeconds: number): FinishItem {
  return { id, text: id, check: { kind: 'command', command: 'true', limitSeconds } };
}

function review(id: string): FinishItem {
  return { id, text: id, check: { kind: 'review', paths: ['docs/**'] } };
}
