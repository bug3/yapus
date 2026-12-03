import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type {
  DecisionRecordRow,
} from '../../../../../../hooks/claude/delegator/decisions/store/decision-row-kinds.ts';
import {
  readDecisionRows,
} from '../../../../../../hooks/claude/delegator/decisions/store/read-decision-rows.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';

const TIME = '2026-12-01T08:00:00.000Z';
const BASE = { n: 1, time: TIME, project: '/project', session: 'session' } as const;
const BOX: DecisionRecordRow = {
  ...BASE,
  id: '2026-12:1',
  origin: 'census:a1',
  kind: 'box',
  question: 'Which files?',
  header: 'Files',
  options: [{ label: 'a (Recommended)', description: 'A' }, { label: 'b', description: 'B' }],
  multiSelect: true,
  recommended: ['a (Recommended)'],
  answer: ['a (Recommended)', 'b'],
  notes: 'both',
  form: 'other-option',
};
const TYPED: DecisionRecordRow = {
  ...BASE,
  id: '2026-12:2',
  n: 2,
  kind: 'typed',
  question: 'Which name?',
  choice: 'decisions',
  quote: 'decisions',
  quoteTime: TIME,
};
const CORRECTION: DecisionRecordRow = {
  ...BASE,
  id: '2026-12:3',
  n: 3,
  kind: 'correction',
  choice: 'agents',
  quote: '-> agents',
  quoteTime: TIME,
  question: 'Which name?',
  corrects: '2026-12:2',
};
const CONFIRMATION: DecisionRecordRow = {
  ...BASE,
  id: '2026-12:4',
  n: 4,
  kind: 'confirmation',
  confirms: '2026-12:5',
  quote: '3 ok',
  quoteTime: TIME,
};
const MODEL: DecisionRecordRow = {
  ...BASE,
  id: '2026-12:5',
  n: 5,
  kind: 'model',
  run: '2026-12-01T08-57-01Z',
  runRow: 3,
  subject: 'name',
  choice: 'agents',
  reason: 'the owner said so',
  source: 'recommendation',
  question: 'Which name?',
};
const AGREEMENT: DecisionRecordRow = {
  ...BASE,
  id: '2026-12:6',
  n: 6,
  kind: 'agreement',
  choice: 'agreement 0123456789ab',
  quote: 'ok, go ahead',
  quoteTime: TIME,
};

test('reads a row of each kind back as written', (t) => {
  const directory = makeTempDir(t);

  writeFileSync(
    join(directory, '2026-12.jsonl'),
    [BOX, TYPED, CORRECTION, CONFIRMATION, MODEL, AGREEMENT]
      .map((row) => `${ JSON.stringify(row) }\n`)
      .join(''),
  );

  assert.deepEqual(readDecisionRows(directory), {
    rows: [BOX, TYPED, CORRECTION, CONFIRMATION, MODEL, AGREEMENT],
    unreadable: 0,
  });
});

test('reads every month file, the oldest month first', (t) => {
  const directory = makeTempDir(t);

  writeFileSync(join(directory, '2026-12.jsonl'), `${ JSON.stringify(TYPED) }\n`);
  writeFileSync(join(directory, '2026-11.jsonl'), `${ JSON.stringify(BOX) }\n`);

  assert.deepEqual(readDecisionRows(directory).rows, [BOX, TYPED]);
});

test('skips and counts a line that is not JSON, of no known kind or missing a field', (t) => {
  const directory = makeTempDir(t);
  const typedWithoutQuestion = { ...TYPED, question: undefined };
  const agreementWithoutQuote = { ...AGREEMENT, quote: undefined };

  writeFileSync(
    join(directory, '2026-12.jsonl'),
    `{"id":"2026-12:1","n":1,"ti\n${ JSON.stringify({ ...TYPED, kind: 'later' }) }\n`
      + `${ JSON.stringify(typedWithoutQuestion) }\n${ JSON.stringify({ ...BOX, n: '1' }) }\n`
      + `${ JSON.stringify(agreementWithoutQuote) }\n\n${ JSON.stringify(MODEL) }\n`,
  );

  assert.deepEqual(readDecisionRows(directory), { rows: [MODEL], unreadable: 5 });
});

test('skips a box row of an unknown form', (t) => {
  const directory = makeTempDir(t);

  writeFileSync(
    join(directory, '2026-12.jsonl'),
    `${ JSON.stringify({ ...BOX, form: 'own' }) }\n`,
  );

  assert.deepEqual(readDecisionRows(directory), { rows: [], unreadable: 1 });
});

test('reads no rows from a directory that does not exist', (t) => {
  assert.deepEqual(readDecisionRows(join(makeTempDir(t), 'decisions')), {
    rows: [],
    unreadable: 0,
  });
});

test('leaves out the ignore file, a lock file and other files beside the month files', (t) => {
  const directory = makeTempDir(t);

  writeFileSync(join(directory, '.gitignore'), '*\n');
  writeFileSync(join(directory, '2026-12.jsonl.lock'), '');
  writeFileSync(join(directory, 'notes.jsonl'), `${ JSON.stringify(BOX) }\n`);

  assert.deepEqual(readDecisionRows(directory), { rows: [], unreadable: 0 });
});
