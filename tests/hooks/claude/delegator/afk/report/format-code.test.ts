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
