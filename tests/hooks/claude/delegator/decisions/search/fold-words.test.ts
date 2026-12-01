import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  foldWords,
} from '../../../../../../hooks/claude/delegator/decisions/search/fold-words.ts';

test('takes lower case and removes accents', () => {
  assert.deepEqual(foldWords('Décision ÇÖZÜM'), ['decision', 'cozum']);
});

test('folds the dotted capital I to i without a locale', () => {
  assert.deepEqual(foldWords('İSİM ısı'), ['isim', 'ısı']);
});

test('splits on every character that is not a letter or a digit', () => {
  assert.deepEqual(foldWords("dosya'nın v2-plan, (Recommended)"), [
    'dosya',
    'nın',
    'v2',
    'plan',
    'recommended',
  ]);
});

test('folds a compatibility form to its plain letters', () => {
  assert.deepEqual(foldWords('ﬁle'), ['file']);
});

test('gives no word for a text of no letter or digit', () => {
  assert.deepEqual(foldWords(' -> , '), []);
});
