import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  classifyDecisions,
} from '../../../../../../hooks/claude/autonomia/decisions/search/classify-decisions.ts';
import type {
  BoxForm,
  DecisionRecordRow,
} from '../../../../../../hooks/shared/decisions/decision-row-kinds.ts';

const BASE = {
  time: '2026-12-01T08:00:00.000Z',
  project: '/project',
  session: 'session',
} as const;
const LATER = '2026-12-01T09:00:00.000Z';

test('gives each kind and form its class', () => {
  const rows = [
    box(1, 'took-recommended'),
    box(2, 'other-option'),
    box(3, 'no-recommendation'),
    box(4, 'own-text'),
    typed(5),
    correction(6),
  ];

  assert.deepEqual(classifyDecisions(rows).map(({ row, searchClass }) => [row.id, searchClass]), [
    ['2026-12:1', 'weak'],
    ['2026-12:2', 'dissent'],
    ['2026-12:3', 'pick'],
    ['2026-12:4', 'dissent'],
    ['2026-12:5', 'dissent'],
    ['2026-12:6', 'correction'],
  ]);
});

test('shows a model row only once confirmed, as weak, and never a confirmation', () => {
  const rows = [model(1), model(2), confirmation(3, '2026-12:2')];

  assert.deepEqual(classifyDecisions(rows).map(({ row, searchClass }) => [row.id, searchClass]), [
    ['2026-12:2', 'weak'],
  ]);
});

test('never shows an agreement row, the person\'s ok to one text', () => {
  const rows = [typed(1), agreement(2)];

  assert.deepEqual(classifyDecisions(rows).map(({ row }) => row.id), ['2026-12:1']);
});

test('never shows a lesson row, the disposition of another row', () => {
  const rows = [correction(1), lesson(2, '2026-12:1')];

  assert.deepEqual(classifyDecisions(rows).map(({ row }) => row.id), ['2026-12:1']);
});

test('shows a corrected row as its correction, with the rows it stands for', () => {
  const rows = [
    model(1),
    correction(2, { corrects: '2026-12:1' }),
    correction(3, { corrects: '2026-12:2' }),
    box(4, 'took-recommended'),
    confirmation(5, '2026-12:4'),
  ];
  const shown = classifyDecisions(rows);

  assert.deepEqual(shown.map(({ row, corrected }) => [row.id, corrected.map(({ id }) => id)]), [
    ['2026-12:3', ['2026-12:2', '2026-12:1']],
    ['2026-12:4', []],
  ]);
});

test('shows a correction of a row the record does not hold with no row behind it', () => {
  const rows = [correction(1, { corrects: '2026-11:9' })];

  assert.deepEqual(classifyDecisions(rows).map(({ row, corrected }) => [row.id, corrected]), [
    ['2026-12:1', []],
  ]);
});

test('shows of several corrections of one row the newest alone, in place of the others', () => {
  const rows = [
    box(1, 'took-recommended'),
    correction(2, { corrects: '2026-12:1' }),
    correction(3, { corrects: '2026-12:1' }),
    correction(4, { corrects: '2026-12:1' }),
  ];

  assert.deepEqual(
    classifyDecisions(rows).map(({ row, corrected }) => [row.id, corrected.map(({ id }) => id)]),
    [['2026-12:4', ['2026-12:1', '2026-12:3', '2026-12:2']]],
  );
});

test('takes the newest correction of one row by its time before its place in the record', () => {
  const rows = [
    box(1, 'took-recommended'),
    correction(2, { corrects: '2026-12:1', time: LATER }),
    correction(3, { corrects: '2026-12:1' }),
  ];

  assert.deepEqual(
    classifyDecisions(rows).map(({ row, corrected }) => [row.id, corrected.map(({ id }) => id)]),
    [['2026-12:2', ['2026-12:1', '2026-12:3']]],
  );
});

test('hides the confirmed row behind a correction that names its confirmation', () => {
  const rows = [model(1), confirmation(2, '2026-12:1'), correction(3, { corrects: '2026-12:2' })];

  assert.deepEqual(
    classifyDecisions(rows).map(({ row, corrected }) => [row.id, corrected.map(({ id }) => id)]),
    [['2026-12:3', ['2026-12:2', '2026-12:1']]],
  );
});

test('takes a correction of a confirmation and one of the row it confirms as one decision', () => {
  const rows = [
    model(1),
    confirmation(2, '2026-12:1'),
    correction(3, { corrects: '2026-12:1' }),
    correction(4, { corrects: '2026-12:2' }),
  ];

  assert.deepEqual(
    classifyDecisions(rows).map(({ row, corrected }) => [row.id, corrected.map(({ id }) => id)]),
    [['2026-12:4', ['2026-12:2', '2026-12:1', '2026-12:3']]],
  );
});

test('takes a correction of a correction and a later one of the first row as one decision', () => {
  const rows = [
    model(1),
    correction(2, { corrects: '2026-12:1' }),
    correction(3, { corrects: '2026-12:2' }),
    correction(4, { corrects: '2026-12:1', time: LATER }),
    confirmation(5, '2026-12:1'),
  ];

  assert.deepEqual(
    classifyDecisions(rows).map(({ row, corrected }) => [row.id, corrected.map(({ id }) => id)]),
    [['2026-12:4', ['2026-12:1', '2026-12:2', '2026-12:3']]],
  );
});

test('shows the newest correction by time when an older one names it', () => {
  const rows = [
    model(1),
    correction(2, { corrects: '2026-12:1', time: LATER }),
    correction(3, { corrects: '2026-12:2' }),
  ];

  assert.deepEqual(
    classifyDecisions(rows).map(({ row, corrected }) => [row.id, corrected.map(({ id }) => id)]),
    [['2026-12:2', ['2026-12:1', '2026-12:3']]],
  );
});

test('shows a decision confirmed after its corrections as confirmed, without them', () => {
  const rows = [
    model(1),
    correction(2, { corrects: '2026-12:1' }),
    correction(3, { corrects: '2026-12:2' }),
    confirmation(4, '2026-12:1', LATER),
  ];

  assert.deepEqual(
    classifyDecisions(rows).map(({ row, searchClass, corrected }) =>
      [row.id, searchClass, corrected.map(({ id }) => id)]),
    [['2026-12:1', 'weak', []]],
  );
});

test('shows a correction given after a confirmation of the same decision', () => {
  const rows = [
    model(1),
    confirmation(2, '2026-12:1'),
    correction(3, { corrects: '2026-12:1', time: LATER }),
  ];

  assert.deepEqual(
    classifyDecisions(rows).map(({ row, searchClass, corrected }) =>
      [row.id, searchClass, corrected.map(({ id }) => id)]),
    [['2026-12:3', 'correction', ['2026-12:1']]],
  );
});

test('takes the newest of a correction and a confirmation by time before place', () => {
  const rows = [
    model(1),
    correction(2, { corrects: '2026-12:1', time: LATER }),
    confirmation(3, '2026-12:1'),
  ];

  assert.deepEqual(
    classifyDecisions(rows).map(({ row, searchClass, corrected }) =>
      [row.id, searchClass, corrected.map(({ id }) => id)]),
    [['2026-12:2', 'correction', ['2026-12:1']]],
  );
});

test('ends a correction chain where it loops back to a row already met', () => {
  const rows = [
    correction(1, { corrects: '2026-12:2', time: LATER }),
    correction(2, { corrects: '2026-12:3' }),
    correction(3, { corrects: '2026-12:2' }),
  ];

  assert.deepEqual(
    classifyDecisions(rows).map(({ row, corrected }) => [row.id, corrected.map(({ id }) => id)]),
    [['2026-12:1', ['2026-12:2', '2026-12:3']]],
  );
});

function box(n: number, form: BoxForm): DecisionRecordRow {
  return {
    ...BASE,
    id: `2026-12:${ String(n) }`,
    n,
    kind: 'box',
    question: 'Which name?',
    header: 'Name',
    options: [{ label: 'a (Recommended)', description: 'A' }, { label: 'b', description: 'B' }],
    multiSelect: false,
    recommended: ['a (Recommended)'],
    answer: 'b',
    form,
  };
}

function typed(n: number): DecisionRecordRow {
  return {
    ...BASE,
    id: `2026-12:${ String(n) }`,
    n,
    kind: 'typed',
    question: 'Which name?',
    choice: 'b',
    quote: 'b',
    quoteTime: BASE.time,
  };
}

function correction(
  n: number,
  fields: { readonly corrects?: string; readonly time?: string } = {},
): DecisionRecordRow {
  return {
    ...BASE,
    id: `2026-12:${ String(n) }`,
    n,
    kind: 'correction',
    choice: 'b',
    quote: '-> b',
    quoteTime: BASE.time,
    ...fields,
  };
}

function confirmation(
  n: number,
  confirms: string,
  time: string = BASE.time,
): DecisionRecordRow {
  return {
    ...BASE,
    id: `2026-12:${ String(n) }`,
    n,
    kind: 'confirmation',
    confirms,
    quote: '1 ok',
    quoteTime: BASE.time,
    time,
  };
}

function agreement(n: number): DecisionRecordRow {
  return {
    ...BASE,
    id: `2026-12:${ String(n) }`,
    n,
    kind: 'agreement',
    choice: 'agreement 0123456789ab',
    quote: 'ok',
    quoteTime: BASE.time,
  };
}

function lesson(n: number, lessonOf: string): DecisionRecordRow {
  return {
    ...BASE,
    id: `2026-12:${ String(n) }`,
    n,
    kind: 'lesson',
    lessonOf,
    home: 'nothing',
    reason: 'it will not recur',
  };
}

function model(n: number): DecisionRecordRow {
  return {
    ...BASE,
    id: `2026-12:${ String(n) }`,
    n,
    kind: 'model',
    run: 'run',
    runRow: n,
    subject: 'name',
    choice: 'a',
    reason: 'no precedent',
    source: 'recommendation',
  };
}
