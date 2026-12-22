import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  type BoxOk,
  findBoxOk,
} from '../../../../../../hooks/claude/memento/decisions/record/find-box-ok.ts';
import type {
  AgreementRow,
  BoxRow,
} from '../../../../../../hooks/shared/decisions/decision-row-kinds.ts';

const SESSION = 'person-session';
const OK = 'Approve (Recommended)';
const CHANGE = 'Change something';
const ANSWERED = '2026-12-01T12:00:00.000Z';
const BOX: BoxRow = {
  id: '2026-12:7',
  n: 7,
  time: ANSWERED,
  project: '/project',
  session: SESSION,
  kind: 'box',
  question: 'Is the work agreed?',
  header: 'Ok',
  options: [
    { label: OK, description: 'the build starts' },
    { label: CHANGE, description: 'say what' },
  ],
  multiSelect: false,
  recommended: [OK],
  answer: OK,
  form: 'took-recommended',
};
const AGREEMENT: AgreementRow = {
  id: '2026-12:8',
  n: 8,
  time: '2026-12-01T12:00:05.000Z',
  project: '/project',
  session: SESSION,
  kind: 'agreement',
  choice: 'agreement 0123456789ab',
  quote: OK,
  quoteTime: ANSWERED,
};
const NO_BOX = 'the decision record holds no question box answer of this session';

function refused(cause: string): BoxOk {
  return {
    kind: 'failure',
    detail: `${ cause }; ask for the ok in a question box of its own, with the ok as its one `
      + 'recommended option, its label ending in (Recommended), or record an ok the person typed '
      + 'with --quote',
  };
}

test('finds the ok in the one recommended option of the last box and gives its time', () => {
  assert.deepEqual(findBoxOk([BOX], SESSION, OK), { kind: 'ok', time: ANSWERED });
});

test('finds the ok of a new box after an earlier box gave one', () => {
  const again: BoxRow = { ...BOX, id: '2026-12:9', n: 9, time: '2026-12-01T12:05:00.000Z' };

  assert.deepEqual(
    findBoxOk([BOX, AGREEMENT, again], SESSION, OK),
    { kind: 'ok', time: '2026-12-01T12:05:00.000Z' },
  );
});

test('refuses another option than the recommended one', () => {
  const box: BoxRow = { ...BOX, answer: CHANGE, form: 'other-option' };

  assert.deepEqual(
    findBoxOk([box], SESSION, CHANGE),
    refused('the answer of row 2026-12:7 is not the one recommended option of its box'),
  );
});

test('refuses the person\'s own text', () => {
  const box: BoxRow = { ...BOX, answer: 'yes, but later', form: 'own-text' };

  assert.deepEqual(
    findBoxOk([box], SESSION, 'yes, but later'),
    refused('the answer of row 2026-12:7 is not the one recommended option of its box'),
  );
});

test('refuses an option of a box that recommends two', () => {
  const box: BoxRow = { ...BOX, recommended: [OK, CHANGE] };

  assert.deepEqual(
    findBoxOk([box], SESSION, OK),
    refused('the answer of row 2026-12:7 is not the one recommended option of its box'),
  );
});

test('refuses a multi-select box, naming the labels picked', () => {
  const box: BoxRow = { ...BOX, multiSelect: true, answer: [OK, CHANGE], form: 'other-option' };

  assert.deepEqual(
    findBoxOk([box], SESSION, OK),
    refused('the session\'s last question box, row 2026-12:7, was answered '
      + `"${ OK }, ${ CHANGE }", not "${ OK }"`),
  );
});

test('refuses a label the last box was not answered with, as after a closed box', () => {
  const earlier: BoxRow = {
    ...BOX, recommended: ['JSON (Recommended)'], answer: 'JSON (Recommended)',
  };

  assert.deepEqual(
    findBoxOk([earlier], SESSION, OK),
    refused('the session\'s last question box, row 2026-12:7, was answered '
      + `"JSON (Recommended)", not "${ OK }"`),
  );
});

test('refuses with no box answer in the record', () => {
  assert.deepEqual(findBoxOk([], SESSION, OK), refused(NO_BOX));
});

test('refuses the box answer of another session', () => {
  assert.deepEqual(findBoxOk([{ ...BOX, session: 'other' }], SESSION, OK), refused(NO_BOX));
});

test('refuses the box answer a Codex session gave', () => {
  assert.deepEqual(findBoxOk([{ ...BOX, origin: 'codex' }], SESSION, OK), refused(NO_BOX));
});

test('refuses a box answer that already gave an ok, as to a text changed after it', () => {
  assert.deepEqual(
    findBoxOk([BOX, AGREEMENT], SESSION, OK),
    refused('the answer of row 2026-12:7 already gave the ok of row 2026-12:8'),
  );
});
