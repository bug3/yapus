import assert from 'node:assert/strict';
import { test } from 'node:test';
import type {
  ShownDecision,
  ShownRow,
} from '../../../../../../hooks/claude/delegator/decisions/search/classify-decisions.ts';
import {
  formatSearch,
} from '../../../../../../hooks/claude/delegator/decisions/search/format-search.ts';
import type {
  DecisionRecordRow,
} from '../../../../../../hooks/claude/delegator/decisions/store/decision-row-kinds.ts';

const HERE = '/work/here';
const BASE = {
  n: 1,
  time: '2026-11-20T23:30:00.000-02:00',
  project: HERE,
  session: 'session',
} as const;
const TYPED: ShownRow = {
  ...BASE,
  id: '2026-11:1',
  kind: 'typed',
  question: 'Which\nname?',
  choice: 'agents',
  quote: 'call it  agents',
  quoteTime: BASE.time,
};
const BOX: ShownRow = {
  ...BASE,
  id: '2026-11:2',
  project: '/work/there/',
  kind: 'box',
  question: 'Which files?',
  header: 'Files',
  options: [{ label: 'a (Recommended)', description: 'A' }, { label: 'b', description: 'B' }],
  multiSelect: true,
  recommended: ['a (Recommended)'],
  answer: ['a (Recommended)', 'b'],
  form: 'other-option',
};

test('prints a row with its id, class, project, UTC date, question, answer and quote', () => {
  assert.equal(
    formatSearch([shown(TYPED, 'dissent')], HERE),
    '2026-11:1 dissent, this project, 2026-11-21: Which name? -> agents '
    + '(quote: "call it agents")\n',
  );
});

test('prints another project by the last part of its path and joins a multi-select', () => {
  assert.equal(
    formatSearch([shown(BOX, 'dissent')], HERE),
    '2026-11:2 dissent, there, 2026-11-21: Which files? -> a (Recommended), b\n',
  );
});

test('prints a correction with no question by the question of the row it corrects', () => {
  const correction: ShownRow = {
    ...BASE,
    id: '2026-11:3',
    kind: 'correction',
    choice: 'c',
    quote: '-> c',
    quoteTime: BASE.time,
    corrects: '2026-11:2',
  };

  assert.equal(
    formatSearch([shown(correction, 'correction', [BOX])], HERE),
    '2026-11:3 correction, this project, 2026-11-21: Which files? -> c (quote: "-> c")\n',
  );
});

test('prints a model row with no question by its subject', () => {
  const model: ShownRow = {
    ...BASE,
    id: '2026-11:4',
    kind: 'model',
    run: 'run',
    runRow: 2,
    subject: 'port of the server',
    choice: '8080',
    reason: 'no precedent',
    source: 'recommendation',
  };

  assert.equal(
    formatSearch([shown(model, 'weak')], HERE),
    '2026-11:4 weak, this project, 2026-11-21: port of the server -> 8080\n',
  );
});

test('prints the first 20 rows and the count of rows left out', () => {
  const found = [...Array.from({ length: 22 }).keys()].map((index) =>
    shown({ ...TYPED, id: `2026-11:${ String(index + 1) }` }, 'dissent'));
  const lines = formatSearch(found, HERE).split('\n');

  assert.equal(lines.length, 22);
  assert.match(lines[0] ?? '', /^2026-11:1 dissent,/u);
  assert.match(lines[19] ?? '', /^2026-11:20 dissent,/u);
  assert.equal(lines[20], 'matching rows left out: 2');
  assert.equal(lines[21], '');
});

test('prints 20 rows and no count when 20 match', () => {
  const found = Array.from({ length: 20 }, () => shown(TYPED, 'dissent'));

  assert.equal(formatSearch(found, HERE).split('\n').length, 21);
});

test('prints that no row matches when none does', () => {
  assert.equal(formatSearch([], HERE), 'no decision of the record matches\n');
});

function shown(
  row: ShownRow,
  searchClass: ShownDecision['searchClass'],
  corrected: readonly DecisionRecordRow[] = [],
): ShownDecision {
  return { row, searchClass, corrected };
}
