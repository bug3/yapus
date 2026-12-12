import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  getLiveAsks,
} from '../../../../../../hooks/claude/delegator/afk/record/get-live-asks.ts';
import type {
  StoredRow,
} from '../../../../../../hooks/claude/delegator/afk/record/read-run-rows.ts';

const TIME = '2026-12-12T12:00:00.000Z';
const ASK = { kind: 'ask', items: ['F2', 'F5'], question: 'Ok?', reason: 'plan.md:42' } as const;
const DECISION = {
  kind: 'decision',
  source: 'recommendation',
  subject: 's',
  choice: 'c',
  reason: 'r',
  wayBack: 'w',
  publicInterface: false,
} as const;
const HOLD = { kind: 'hold', item: 'F1', row: 1 } as const;
const REPLY = { kind: 'reply' } as const;
const REVISION = { kind: 'revision', hash: 'h', reason: 'r' } as const;

test('gives no live ask for a record with no ask row', () => {
  assert.deepEqual(getLiveAsks([stored(1, DECISION), stored(2, HOLD)]), []);
});

test('gives every ask row of a record with no reply row, in the record\'s order', () => {
  const rows = [
    stored(1, { ...ASK, source: 'plan' }),
    stored(2, DECISION),
    stored(3, { ...ASK, items: ['F1'] }),
  ];

  assert.deepEqual(getLiveAsks(rows), [
    { n: 1, time: TIME, ...ASK, source: 'plan' },
    { n: 3, time: TIME, ...ASK, items: ['F1'] },
  ]);
});

test('gives only the ask rows after the last reply row', () => {
  const rows = [
    stored(1, ASK),
    stored(2, REPLY),
    stored(3, { ...ASK, source: 'agreement' }),
    stored(4, REPLY),
    stored(5, { ...ASK, items: ['F3'] }),
  ];

  assert.deepEqual(getLiveAsks(rows), [{ n: 5, time: TIME, ...ASK, items: ['F3'] }]);
});

test('gives only the ask rows after the last revision row', () => {
  const rows = [
    stored(1, ASK),
    stored(2, REVISION),
    stored(3, { ...ASK, items: ['F3'] }),
  ];

  assert.deepEqual(getLiveAsks(rows), [{ n: 3, time: TIME, ...ASK, items: ['F3'] }]);
});

test('gives no live ask when a revision row follows every ask row', () => {
  assert.deepEqual(getLiveAsks([stored(1, ASK), stored(2, REVISION)]), []);
});

test('gives no live ask when a reply row follows every ask row', () => {
  assert.deepEqual(getLiveAsks([stored(1, ASK), stored(2, REPLY)]), []);
});

test('leaves out an ask row not of its form', () => {
  const rows = [
    stored(1, { ...ASK, items: [] }),
    stored(2, { ...ASK, items: 'F2' }),
    stored(3, { ...ASK, question: 4 }),
    stored(4, { ...ASK, reason: undefined }),
    stored(5, { ...ASK, source: 'recommendation' }),
    { n: 6, kind: 'ask', fields: { ...ASK, n: 6 } },
    stored(7, ASK),
  ];

  assert.deepEqual(getLiveAsks(rows), [{ n: 7, time: TIME, ...ASK }]);
});

// A row of record.jsonl numbered n at TIME, as readRunRows gives it.
function stored(n: number, fields: Readonly<Record<string, unknown>>): StoredRow {
  return { n, kind: String(fields.kind), fields: { n, time: TIME, ...fields } };
}
