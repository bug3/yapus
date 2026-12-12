import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import {
  readReportRows,
} from '../../../../../../hooks/claude/delegator/afk/report/read-report-rows.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';

const SKIP = { n: 1, time: 't', kind: 'skip', guard: 'money', command: 'buy', reason: 'r' };
const DECISION = {
  n: 2, time: 't', kind: 'decision', source: 'project', subject: 's', choice: 'c',
  reason: 'r', wayBack: 'w', publicInterface: false,
};
const VERDICT = {
  n: 3, time: 't', kind: 'verdict', item: 'F1', verdict: 'APPROVE', hash: 'h', agentId: 'a',
};

test('reads the rows the report shows in the record order', (t) => {
  const path = writeRecord(t, [SKIP, DECISION]);

  assert.deepEqual(
    readReportRows(path),
    { rows: [SKIP, DECISION], unread: 0, liveAsks: [], asks: [] },
  );
});

test('leaves out a row of a kind the report does not show without counting it', (t) => {
  const path = writeRecord(t, [VERDICT, SKIP]);

  assert.deepEqual(readReportRows(path), { rows: [SKIP], unread: 0, liveAsks: [], asks: [] });
});

test('counts a line that is not JSON, of no known kind or missing a field as unread', (t) => {
  const path = writeRecord(t, [
    '{damaged',
    '[1]',
    { ...SKIP, kind: 'other' },
    { ...SKIP, guard: 'no-backup' },
    { ...DECISION, question: 'one' },
    { ...DECISION, n: -1 },
  ]);

  assert.deepEqual(readReportRows(path), { rows: [], unread: 6, liveAsks: [], asks: [] });
});

test('reads a question row with its text and options and counts one without as unread', (t) => {
  const question = { n: 1, time: 't', kind: 'question', text: 'which flag?', options: ['a', 'b'] };
  const path = writeRecord(t, [
    question,
    { ...question, n: 2, options: 'a' },
    { ...question, n: 3, text: undefined },
  ]);

  assert.deepEqual(readReportRows(path), { rows: [question], unread: 2, liveAsks: [], asks: [] });
});

test('reads a proposal row with or without the decisions it comes from', (t) => {
  const proposal = { n: 1, time: 't', kind: 'proposal', rule: 'r', scope: 'all', reason: 'w' };
  const path = writeRecord(t, [proposal, { ...proposal, n: 2, scope: 'project', decisions: [1] }]);

  assert.deepEqual(readReportRows(path), {
    rows: [proposal, { ...proposal, n: 2, scope: 'project', decisions: [1] }],
    unread: 0,
    liveAsks: [],
    asks: [],
  });
});

test('counts a proposal of another scope or with decisions that are not rows as unread', (t) => {
  const proposal = { n: 1, time: 't', kind: 'proposal', rule: 'r', scope: 'all', reason: 'w' };
  const path = writeRecord(t, [
    { ...proposal, scope: 'team' },
    { ...proposal, decisions: ['1'] },
    { ...proposal, decisions: 1 },
    { ...proposal, rule: undefined },
  ]);

  assert.deepEqual(readReportRows(path), { rows: [], unread: 4, liveAsks: [], asks: [] });
});

test('keeps the question number of a decision that answers one', (t) => {
  const path = writeRecord(t, [{ ...DECISION, question: 1 }]);

  assert.deepEqual(readReportRows(path).rows, [{ ...DECISION, question: 1 }]);
});

test('reads every source of the record, a precedent with its ids', (t) => {
  const sources = ['recommendation', 'agreement', 'plan', 'project'].map((source, index) => ({
    ...DECISION, n: index + 1, source,
  }));
  const precedent = { ...DECISION, n: 5, source: 'precedent', precedents: ['2026-11:3'] };
  const path = writeRecord(t, [...sources, precedent]);

  assert.deepEqual(
    readReportRows(path),
    { rows: [...sources, precedent], unread: 0, liveAsks: [], asks: [] },
  );
});

test('counts a precedent without ids and ids on another source as unread', (t) => {
  const path = writeRecord(t, [
    { ...DECISION, source: 'precedent' },
    { ...DECISION, source: 'precedent', precedents: [] },
    { ...DECISION, source: 'precedent', precedents: [3] },
    { ...DECISION, precedents: ['2026-11:3'] },
  ]);

  assert.deepEqual(readReportRows(path), { rows: [], unread: 4, liveAsks: [], asks: [] });
});

test('reads an API step row with its command and counts one without as unread', (t) => {
  const step = { n: 1, time: 't', kind: 'api-step', command: 'ANTHROPIC_API_KEY=x node a.js' };
  const path = writeRecord(t, [step, { ...step, n: 2, command: undefined }]);

  assert.deepEqual(readReportRows(path), { rows: [step], unread: 1, liveAsks: [], asks: [] });
});

test('gives the asks after the last reply as live and shows no ask or reply as a row', (t) => {
  const ask = { n: 1, time: 't', kind: 'ask', items: ['F1'], question: 'q', reason: 'r' };
  const live = { ...ask, n: 3, items: ['F1', 'F2'], source: 'plan' };
  const skip = { ...SKIP, n: 4 };
  const path = writeRecord(t, [ask, { n: 2, time: 't', kind: 'reply' }, live, skip]);

  assert.deepEqual(
    readReportRows(path),
    { rows: [skip], unread: 0, liveAsks: [live], asks: [ask, live] },
  );
});

test('gives every ask of its form, live or ended, in the record order', (t) => {
  const ask = { n: 1, time: 't', kind: 'ask', items: ['F1'], question: 'q', reason: 'r' };
  const later = { ...ask, n: 4, source: 'agreement' };
  const path = writeRecord(t, [
    ask,
    { n: 2, time: 't', kind: 'reply' },
    { ...ask, n: 3, items: [] },
    later,
    { n: 5, time: 't', kind: 'reply' },
  ]);

  assert.deepEqual(readReportRows(path).asks, [ask, later]);
});

test('ends the asks before a reply with no time and counts the reply unread', (t) => {
  const ask = { n: 1, time: 't', kind: 'ask', items: ['F1'], question: 'q', reason: 'r' };
  const path = writeRecord(t, [ask, { n: 2, kind: 'reply' }]);

  assert.deepEqual(readReportRows(path), { rows: [], unread: 1, liveAsks: [], asks: [ask] });
});

test('reads no rows from a missing record', (t) => {
  assert.deepEqual(
    readReportRows(join(makeTempDir(t), 'record.jsonl')),
    { rows: [], unread: 0, liveAsks: [], asks: [] },
  );
});

function writeRecord(t: TestContext, lines: readonly unknown[]): string {
  const path = join(makeTempDir(t), 'record.jsonl');
  const text = lines.map((line) => (typeof line === 'string' ? line : JSON.stringify(line)));

  writeFileSync(path, `${ text.join('\n') }\n`);

  return path;
}
