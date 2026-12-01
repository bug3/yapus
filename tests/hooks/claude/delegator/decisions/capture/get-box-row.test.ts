import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  getBoxRow,
} from '../../../../../../hooks/claude/delegator/decisions/capture/get-box-row.ts';
import type {
  AnsweredQuestion,
  BoxQuestion,
} from '../../../../../../hooks/claude/delegator/decisions/capture/parse-box-call.ts';
import { QUESTIONS } from './make-box-input.ts';

const [COLOR_BOX, SIZES_BOX] = QUESTIONS;

const SIZES_RECOMMENDED: BoxQuestion = {
  ...SIZES_BOX,
  options: [
    { label: 'Small (Recommended)', description: 'The small size' },
    { label: 'Medium', description: 'The medium size' },
    { label: 'Large (Recommended)', description: 'The large size' },
  ],
};

// Labels that hold the separator of a multi-select answer.
const JOINED_LABELS: BoxQuestion = {
  question: 'Which files?',
  header: 'Files',
  options: [
    { label: 'a, b', description: 'Both' },
    { label: 'a', description: 'One' },
    { label: 'c', description: 'Another' },
  ],
  multiSelect: true,
};

test('writes a pick of the recommended option as took-recommended', () => {
  assert.deepEqual(getBoxRow(answer(COLOR_BOX, 'Red (Recommended)')), {
    kind: 'box',
    question: 'Which color should the probe use?',
    header: 'Color',
    options: COLOR_BOX.options,
    multiSelect: false,
    recommended: ['Red (Recommended)'],
    answer: 'Red (Recommended)',
    form: 'took-recommended',
  });
});

test('writes a single pick of one of several recommended options as took-recommended', () => {
  const twoRecommended: BoxQuestion = {
    ...COLOR_BOX,
    options: [
      { label: 'A (Recommended)', description: 'The first' },
      { label: 'B (Recommended)', description: 'The second' },
      { label: 'C', description: 'The third' },
    ],
  };

  assert.deepEqual(pick(getBoxRow(answer(twoRecommended, 'A (Recommended)'))), [
    'A (Recommended)',
    'took-recommended',
  ]);
  assert.deepEqual(pick(getBoxRow(answer(twoRecommended, 'C'))), ['C', 'other-option']);
});

test('writes a pick of another option as other-option', () => {
  assert.deepEqual(pick(getBoxRow(answer(COLOR_BOX, 'Blue'))), ['Blue', 'other-option']);
});

test('writes text that is no label as own-text', () => {
  assert.deepEqual(pick(getBoxRow(answer(COLOR_BOX, 'Purple'))), ['Purple', 'own-text']);
});

test('writes a pick with no recommendation shown as no-recommendation', () => {
  assert.deepEqual(pick(getBoxRow(answer(SIZES_BOX, 'Small'))), [['Small'], 'no-recommendation']);
});

test('writes a multi-select answer as its labels', () => {
  const row = getBoxRow(answer(SIZES_BOX, 'Small, Large'));

  assert.deepEqual([row.multiSelect, ...pick(row)], [
    true,
    ['Small', 'Large'],
    'no-recommendation',
  ]);
});

test('writes a multi-select of the recommended labels in any order as took-recommended', () => {
  const row = getBoxRow(answer(SIZES_RECOMMENDED, 'Large (Recommended), Small (Recommended)'));

  assert.deepEqual(pick(row), [
    ['Large (Recommended)', 'Small (Recommended)'],
    'took-recommended',
  ]);
});

test('writes a multi-select of part of the recommended labels as other-option', () => {
  const row = getBoxRow(answer(SIZES_RECOMMENDED, 'Small (Recommended)'));

  assert.deepEqual(pick(row), [['Small (Recommended)'], 'other-option']);
});

test('reads a label that holds the separator as one label', () => {
  assert.deepEqual(pick(getBoxRow(answer(JOINED_LABELS, 'a, b, c'))), [
    ['a, b', 'c'],
    'no-recommendation',
  ]);
  assert.deepEqual(pick(getBoxRow(answer(JOINED_LABELS, 'c, a'))), [
    ['c', 'a'],
    'no-recommendation',
  ]);
  assert.deepEqual(pick(getBoxRow(answer(JOINED_LABELS, 'a, b'))), [
    ['a, b'],
    'no-recommendation',
  ]);
});

// The longest label first, "a, b", leaves "c", which is no label, so the
// reading backs off to "a" and "b, c".
test('reads labels the longest first cannot reach by backing off', () => {
  const box: BoxQuestion = {
    ...JOINED_LABELS,
    options: [
      { label: 'a, b', description: 'Both' },
      { label: 'a', description: 'One' },
      { label: 'b, c', description: 'Two' },
    ],
  };

  assert.deepEqual(pick(getBoxRow(answer(box, 'a, b, c'))), [['a', 'b, c'], 'no-recommendation']);
});

test('writes a multi-select answer that is not distinct labels as own-text', () => {
  assert.deepEqual(pick(getBoxRow(answer(SIZES_BOX, 'Small, Purple'))), [
    'Small, Purple',
    'own-text',
  ]);
  assert.deepEqual(pick(getBoxRow(answer(SIZES_BOX, 'Small, Small'))), [
    'Small, Small',
    'own-text',
  ]);
});

test('marks only a label that ends in (Recommended) as recommended', () => {
  const marked: BoxQuestion = {
    ...COLOR_BOX,
    options: [
      { label: 'Red (Önerilen)', description: 'A' },
      { label: 'Blue (recommended)', description: 'B' },
      { label: '(Recommended) Green', description: 'C' },
      { label: 'Recommended', description: 'D' },
    ],
  };
  const row = getBoxRow(answer(marked, 'Red (Önerilen)'));

  assert.deepEqual([row.recommended, row.form], [[], 'no-recommendation']);
});

test('keeps the notes typed beside the answer', () => {
  const row = getBoxRow({ box: COLOR_BOX, answer: 'Blue', notes: 'Red is taken' });

  assert.equal(row.notes, 'Red is taken');
});

function answer(box: BoxQuestion, text: string): AnsweredQuestion {
  return { box, answer: text };
}

function pick(row: ReturnType<typeof getBoxRow>): readonly unknown[] {
  return [row.answer, row.form];
}
