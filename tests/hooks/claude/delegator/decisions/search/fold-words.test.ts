import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  foldWords,
} from '../../../../../../hooks/claude/delegator/decisions/search/fold-words.ts';

test('takes lower case and removes accents', () => {
  assert.deepEqual(foldWords('Décision ÇÖZÜM'), ['decision', 'cozum']);
});

test('folds the dotted capital I to i without a locale', () => {
  assert.deepEqual(foldWords('İSİM'), ['isim']);
});

test('folds one word written with a capital I and with a dotless i alike', () => {
  assert.deepEqual(foldWords('ISI ısı'), ['isi', 'isi']);
});

test('splits on every character that is not a letter or a digit', () => {
  assert.deepEqual(foldWords("dosya'nın v2-plan, (Recommended)"), [
    'dosya',
    'nin',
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
