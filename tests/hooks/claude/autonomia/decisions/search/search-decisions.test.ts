import assert from 'node:assert/strict';
import { type TestContext, test } from 'node:test';
import {
  searchDecisions,
} from '../../../../../../hooks/claude/autonomia/decisions/search/search-decisions.ts';
import type {
  BoxForm,
  NewDecisionRecordRow,
} from '../../../../../../hooks/shared/decisions/decision-row-kinds.ts';
import {
  readDecisionRows,
} from '../../../../../../hooks/shared/decisions/read-decision-rows.ts';
import {
  type GivenRow,
  makeDecisionRecord,
} from '../../../shared/decisions/helpers/make-decision-record.ts';

const HERE = '/work/here';
const THERE = '/work/there';
const SESSION = 'session';

test('orders by class, then this project first, then newest first', (t) => {
  const { ids, found } = search(t, [
    given('2026-11-20', box(HERE, 'took-recommended', 'Which file name?')),
    given('2026-11-10', correction(THERE, 'Which file name?')),
    given('2026-11-25', box(THERE, 'other-option', 'Which file name?')),
    given('2026-11-15', typed(HERE, 'Which file name?')),
    given('2026-11-18', box(HERE, 'no-recommendation', 'Which file name?')),
    given('2026-11-28', box(THERE, 'took-recommended', 'Which file name?')),
    given('2026-11-22', box(HERE, 'took-recommended', 'Which file name?')),
  ], ['file name']);

  assert.deepEqual(found, [ids[1], ids[3], ids[2], ids[4], ids[6], ids[0], ids[5]]);
});

test('shows a correction of another project before a weak answer of this one', (t) => {
  const { ids, found } = search(t, [
    given('2026-11-29', box(HERE, 'took-recommended', 'Which port?')),
    given('2026-11-01', correction(THERE, 'Which port?')),
  ], ['port']);

  assert.deepEqual(found, [ids[1], ids[0]]);
});

test('puts the later row of one time first', (t) => {
  const { ids, found } = search(t, [
    given('2026-11-20', box(HERE, 'own-text', 'Which port?')),
    given('2026-11-20', box(HERE, 'own-text', 'Which port?')),
  ], ['port']);

  assert.deepEqual(found, [ids[1], ids[0]]);
});

test('never shows an unconfirmed model row', (t) => {
  const { found } = search(t, [given('2026-11-20', model('Which port?'))], ['port']);

  assert.deepEqual(found, []);
});

test('shows a confirmed model row', (t) => {
  const { ids, found } = search(t, [
    given('2026-11-20', model('Which port?')),
    given('2026-11-21', {
      kind: 'confirmation',
      project: HERE,
      session: SESSION,
      confirms: '2026-11:1',
      quote: '1 ok',
      quoteTime: '2026-11-21T10:00:00.000Z',
    }),
  ], ['port']);

  assert.deepEqual(found, [ids[0]]);
});

test('never shows a lesson row, even one whose reason holds the words', (t) => {
  const { ids, found } = search(t, [
    given('2026-11-20', correction(HERE, 'Which port?')),
    given('2026-11-21', {
      kind: 'lesson',
      project: HERE,
      session: SESSION,
      lessonOf: '2026-11:1',
      home: 'nothing',
      reason: 'the port is fixed by the server',
    }),
  ], ['port']);

  assert.deepEqual(found, [ids[0]]);
});

test('shows a corrected row as its correction, found by the corrected row words', (t) => {
  const { ids, found } = search(t, [
    given('2026-11-20', box(HERE, 'took-recommended', 'Which port?')),
    given('2026-11-21', {
      kind: 'correction',
      project: HERE,
      session: SESSION,
      choice: '8080',
      quote: '-> 8080',
      quoteTime: '2026-11-21T10:00:00.000Z',
      corrects: '2026-11:1',
    }),
  ], ['port']);

  assert.deepEqual(found, [ids[1]]);
});

test('matches a word start after folding accents and case', (t) => {
  const { ids, found } = search(t, [
    given('2026-11-20', box(HERE, 'own-text', 'Quelle decision?')),
    given('2026-11-21', box(HERE, 'own-text', 'Bu dosyası nerede?')),
    given('2026-11-22', box(HERE, 'own-text', 'Which port?')),
  ], ['Décision', 'dosya']);

  assert.deepEqual(found, [ids[1], ids[0]]);
});

test('matches a word of an option and a word of a quote', (t) => {
  const { ids, found } = search(t, [
    given('2026-11-20', box(HERE, 'own-text', 'Which one?')),
    given('2026-11-21', typed(HERE, 'Which one?')),
  ], ['beta', 'zeta']);

  assert.deepEqual(found, [ids[1], ids[0]]);
});

test('leaves out a row that holds only some words of a group', (t) => {
  const { found } = search(t, [given('2026-11-20', box(HERE, 'own-text', 'Which port?'))], [
    'port zebra',
  ]);

  assert.deepEqual(found, []);
});

test('matches no row with a group of no word', (t) => {
  const { found } = search(t, [given('2026-11-20', box(HERE, 'own-text', 'Which port?'))], [
    ' -> ',
  ]);

  assert.deepEqual(found, []);
});

// Writes the rows into a temporary record, reads them back and searches
// them from HERE, giving the ids written and the ids found in order.
function search(
  t: TestContext,
  rows: readonly GivenRow[],
  groups: readonly string[],
): { readonly ids: readonly string[]; readonly found: readonly string[] } {
  const { directory, ids } = makeDecisionRecord(t, rows);
  const found = searchDecisions(readDecisionRows(directory).rows, groups, HERE);

  return { ids, found: found.map(({ row }) => row.id) };
}

function given(date: string, row: NewDecisionRecordRow): GivenRow {
  return { time: `${ date }T10:00:00.000Z`, row };
}

function box(project: string, form: BoxForm, question: string): NewDecisionRecordRow {
  return {
    kind: 'box',
    project,
    session: SESSION,
    question,
    header: 'Pick',
    options: [
      { label: 'alpha (Recommended)', description: 'the first' },
      { label: 'beta', description: 'the second' },
    ],
    multiSelect: false,
    recommended: ['alpha (Recommended)'],
    answer: 'alpha (Recommended)',
    form,
  };
}

function typed(project: string, question: string): NewDecisionRecordRow {
  return {
    kind: 'typed',
    project,
    session: SESSION,
    question,
    choice: 'gamma',
    quote: 'take zeta',
    quoteTime: '2026-11-20T09:00:00.000Z',
  };
}

function correction(project: string, question: string): NewDecisionRecordRow {
  return {
    kind: 'correction',
    project,
    session: SESSION,
    question,
    choice: 'gamma',
    quote: '-> gamma',
    quoteTime: '2026-11-01T09:00:00.000Z',
  };
}

function model(question: string): NewDecisionRecordRow {
  return {
    kind: 'model',
    project: HERE,
    session: SESSION,
    run: 'run',
    runRow: 1,
    subject: 'port',
    choice: '3000',
    reason: 'no precedent',
    source: 'recommendation',
    question,
  };
}
