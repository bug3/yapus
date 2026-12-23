import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  parseAgreement,
} from '../../../../../../hooks/shared/discussion/parse-agreement.ts';

const WORK = ['## Work', '', 'Add a check.', ''];
const AGREED = '- P1. finish, agreed: the check passes; evidence: npm test; source: the person';
const PLAIN = '- P2. out, agreed: the README; source: the person';
const DEFERRED = '- P3. texts, deferred: the README text; rule: the person approves it on return'
  + '; decides: the person';
const NOT_ARISING = '- P4. money, not arising: the work runs no paid step';
const OK = ['## Ok', '', '- Row 2026-12:21'];

function agreement(points: readonly string[], ok: readonly string[] = OK): string {
  return [...WORK, '## Points', '', ...points, '', ...ok, ''].join('\n');
}

test('reads each point with its line, kind, state and evidence', () => {
  const parsed = parseAgreement(agreement([AGREED, PLAIN, DEFERRED, NOT_ARISING]));

  assert.deepEqual(parsed.points, [
    { id: 'P1', line: 7, kind: 'finish', state: 'agreed', evidence: true },
    { id: 'P2', line: 8, kind: 'out', state: 'agreed', evidence: false },
    { id: 'P3', line: 9, kind: 'texts', state: 'deferred', evidence: false },
    { id: 'P4', line: 10, kind: 'money', state: 'not arising', evidence: false },
  ]);
  assert.deepEqual(parsed.problems, []);
});

test('reads the row the Ok section cites with its line', () => {
  assert.deepEqual(parseAgreement(agreement([PLAIN])).ok, { line: 11, row: '2026-12:21' });
});

test('reads no ok from an Ok section without a line', () => {
  const parsed = parseAgreement(agreement([PLAIN], ['## Ok', '']));

  assert.equal(parsed.ok, undefined);
  assert.deepEqual(parsed.problems, []);
});

test('reads no ok from a text without an Ok section', () => {
  const parsed = parseAgreement(agreement([PLAIN], []));

  assert.equal(parsed.ok, undefined);
  assert.deepEqual(parsed.problems, []);
});

test('takes the source after its last occurrence', () => {
  const parsed = parseAgreement(agreement([
    '- P1. finish, agreed: a; source: b; evidence: c; source: d',
  ]));

  assert.deepEqual(parsed.points, [
    { id: 'P1', line: 7, kind: 'finish', state: 'agreed', evidence: true },
  ]);
});

test('gives a problem for a text without a Work section', () => {
  const parsed = parseAgreement(['## Points', '', PLAIN, ''].join('\n'));

  assert.deepEqual(parsed.problems, [{ detail: 'no ## Work section' }]);
});

test('gives a problem on its heading for a Work section without a line', () => {
  const parsed = parseAgreement(['## Work', '', '## Points', '', PLAIN].join('\n'));

  assert.deepEqual(parsed.problems, [{ line: 1, detail: '## Work holds no line' }]);
});

test('gives a problem for a text without a Points section', () => {
  const parsed = parseAgreement([...WORK, ...OK].join('\n'));

  assert.deepEqual(parsed.points, []);
  assert.deepEqual(parsed.problems, [{ detail: 'no ## Points section' }]);
});

test('gives a problem on its line for a line not of the point form', () => {
  const parsed = parseAgreement(agreement([PLAIN, '- P2. out agreed: the README']));

  assert.deepEqual(parsed.problems, [{
    line: 8,
    detail: 'not a point line: - P<n>. <kind>, agreed|deferred|not arising: <text>',
  }]);
});

test('gives a problem for a point that stands in a section of its own', () => {
  const parsed = parseAgreement([
    ...WORK, '## Points', PLAIN, '## Deferred', '- P9. money, deferred: whether to pay', ...OK,
  ].join('\n'));
  const lines = [...WORK, '## Points', PLAIN, '## Deferred'];

  assert.deepEqual(parsed.problems, [{
    line: lines.length + 1, detail: 'P9 stands outside ## Points; move it there',
  }]);
});

test('gives a problem naming the first line for an id given twice', () => {
  const parsed = parseAgreement(agreement([PLAIN, '- P2. names, not arising: no name']));

  assert.deepEqual(parsed.points, [
    { id: 'P2', line: 7, kind: 'out', state: 'agreed', evidence: false },
  ]);
  assert.deepEqual(parsed.problems, [{ line: 8, detail: 'P2 given twice, first at line 7' }]);
});

test('gives a problem for an id given twice whose first line breaks its form', () => {
  const parsed = parseAgreement(agreement(['- P2. out, agreed: the README', PLAIN]));

  assert.deepEqual(parsed.points, []);
  assert.deepEqual(parsed.problems[1], { line: 8, detail: 'P2 given twice, first at line 7' });
});

test('gives a problem for an agreed point without a source', () => {
  const parsed = parseAgreement(agreement(['- P1. out, agreed: the README']));

  assert.deepEqual(parsed.points, []);
  assert.deepEqual(parsed.problems, [{
    line: 7,
    detail: 'agreed point P1 names no source: end it in ; source: <where the answer comes from>',
  }]);
});

test('gives a problem for an agreed point with an empty source', () => {
  const parsed = parseAgreement(agreement(['- P1. out, agreed: the README; source:  ']));

  assert.deepEqual(parsed.problems, [{
    line: 7,
    detail: 'agreed point P1 names no source: end it in ; source: <where the answer comes from>',
  }]);
});

test('gives a problem for an agreed point with an empty evidence', () => {
  const parsed = parseAgreement(agreement([
    '- P1. finish, agreed: it passes; evidence:  ; source: the person',
  ]));

  assert.deepEqual(parsed.problems, [{
    line: 7,
    detail: 'agreed point P1 has an empty evidence',
  }]);
});

test('gives a problem for an agreed point without an answer before its fields', () => {
  const parsed = parseAgreement(agreement([
    '- P1. finish, agreed:  ; evidence: npm test; source: x',
  ]));

  assert.deepEqual(parsed.problems, [{
    line: 7,
    detail: 'agreed point P1 gives no answer before its fields',
  }]);
});

test('gives a problem for a deferred point without a rule', () => {
  const parsed = parseAgreement(agreement(['- P3. texts, deferred: the README text']));

  assert.deepEqual(parsed.problems, [{
    line: 7,
    detail: 'deferred point P3 names no rule: end it in '
      + '; rule: <the rule or the moment that decides it>; decides: <who decides it then>',
  }]);
});

test('gives a problem for a deferred point without a decider', () => {
  const parsed = parseAgreement(agreement([
    '- P3. texts, deferred: the README text; rule: the person approves it on return',
  ]));

  assert.deepEqual(parsed.problems, [{
    line: 7,
    detail: 'deferred point P3 names no decider: end it in ; decides: <who decides it then>',
  }]);
});

test('gives a problem for a deferred point with an empty decider', () => {
  const parsed = parseAgreement(agreement([
    '- P3. texts, deferred: the README text; rule: on return; decides:  ',
  ]));

  assert.deepEqual(parsed.problems, [{
    line: 7,
    detail: 'deferred point P3 names no decider: end it in ; decides: <who decides it then>',
  }]);
});

test('gives a problem for a deferred point without text before its rule', () => {
  const parsed = parseAgreement(agreement([
    '- P3. texts, deferred:  ; rule: on return; decides: the person',
  ]));

  assert.deepEqual(parsed.problems, [{
    line: 7,
    detail: 'deferred point P3 says nothing before its rule',
  }]);
});

test('gives a problem for an Ok line not of the row form', () => {
  const parsed = parseAgreement(agreement([PLAIN], ['## Ok', '', '- Row 21']));

  assert.equal(parsed.ok, undefined);
  assert.deepEqual(parsed.problems, [{ line: 11, detail: 'not a row line: - Row <YYYY-MM>:<n>' }]);
});

test('gives a problem for a second Ok line', () => {
  const parsed = parseAgreement(agreement([PLAIN], [...OK, '- Row 2026-12:22']));

  assert.deepEqual(parsed.ok, { line: 11, row: '2026-12:21' });
  assert.deepEqual(parsed.problems, [{ line: 12, detail: '## Ok holds more than one line' }]);
});

test('names the text by the first 12 hex digits of its hash', () => {
  assert.equal(parseAgreement('## Work\n\nAdd a check.\n').okChoice, 'agreement 67f072e2e907');
});

test('gives the same choice for texts that differ only in their Ok section', () => {
  const withOk = parseAgreement(agreement([PLAIN, DEFERRED]));
  const withoutOk = parseAgreement(agreement([PLAIN, DEFERRED], []));

  assert.equal(withOk.okChoice, withoutOk.okChoice);
});

test('gives the same choice for texts that differ only in trailing space', () => {
  const plain = parseAgreement(agreement([PLAIN, DEFERRED]));
  const spaced = parseAgreement(`${ agreement([`${ PLAIN }  `, `${ DEFERRED }\t`]) }\n\n`);

  assert.equal(plain.okChoice, spaced.okChoice);
});

test('gives another choice for a changed point', () => {
  const before = parseAgreement(agreement([PLAIN, DEFERRED]));
  const after = parseAgreement(agreement([PLAIN, DEFERRED.replace('on return', 'today')]));

  assert.notEqual(before.okChoice, after.okChoice);
});
