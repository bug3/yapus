import assert from 'node:assert/strict';
import { test } from 'node:test';
import { quoteWord } from '../../../../hooks/shared/shell/quote-word.ts';

test('leaves a plain path as it is', () => {
  assert.equal(quoteWord('/home/person/.claude/run.sh'), '/home/person/.claude/run.sh');
});

test('quotes a word with a space', () => {
  assert.equal(quoteWord('/tmp/my app'), "'/tmp/my app'");
});

test('closes, escapes and reopens a single quote in a quoted word', () => {
  assert.equal(quoteWord("it's"), "'it'\\''s'");
});

test('quotes an empty word', () => {
  assert.equal(quoteWord(''), "''");
});
