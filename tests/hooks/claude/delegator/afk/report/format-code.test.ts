import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  formatCode,
  formatCodeBlock,
  toOneLine,
} from '../../../../../../hooks/claude/delegator/afk/report/format-code.ts';

test('writes a code span longer than any backtick run inside, padded at a backtick end', () => {
  assert.deepEqual(
    [formatCode('npm test'), formatCode('echo `date`'), formatCode('`a`` b')],
    ['`npm test`', '`` echo `date` ``', '``` `a`` b ```'],
  );
});

test('reads the line breaks of a code span as spaces', () => {
  assert.equal(formatCode('a\n  b'), '`a b`');
});

test('writes a fenced block past the backtick runs inside, indented but its empty lines', () => {
  assert.deepEqual(formatCodeBlock('gh pr create --body "a\n\n````b"', '  '), [
    '  `````',
    '  gh pr create --body "a',
    '',
    '  ````b"',
    '  `````',
  ]);
});

test('writes a model text as one line', () => {
  assert.equal(toOneLine(' keep it\n\n  in memory '), 'keep it in memory');
});

test('folds every kind of line terminator and white space run into one space', () => {
  assert.deepEqual(
    ['a\r\nb', 'a\rb', 'a\u2028b', 'a\u2029b', 'a\u0085b', 'a \t\v\f b'].map(toOneLine),
    ['a b', 'a b', 'a b', 'a b', 'a b', 'a b'],
  );
});

test('keeps a code span on one line whatever line terminator its text holds', () => {
  assert.equal(formatCode('git\u2028push\r\n-f'), '`git push -f`');
});

test('keeps every white space of a code span that holds no line terminator', () => {
  assert.equal(formatCode('a  b\tc\u00a0d'), '`a  b\tc\u00a0d`');
});

test('splits a fenced block at a carriage return as at a line feed', () => {
  assert.deepEqual(formatCodeBlock('a\rb\r\nc', ''), ['```', 'a', 'b', 'c', '```']);
});

test('folds a vertical tab or a form feed in a code span as a line terminator', () => {
  assert.deepEqual([formatCode('a\fb'), formatCode('a\vb')], ['`a b`', '`a b`']);
});
