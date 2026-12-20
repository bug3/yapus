import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  getListDiff,
} from '../../../../../../../hooks/claude/autonomia/afk/record/judge/get-list-diff.ts';

test('writes a list from nothing as its whole text in added lines', () => {
  assert.equal(
    getListDiff(undefined, '{\n  "goals": [],\n  "items": []\n}\n'),
    '--- /dev/null\n+++ b/finish.json\n@@ -0,0 +1,4 @@\n'
      + '+{\n+  "goals": [],\n+  "items": []\n+}\n',
  );
});

test('marks a changed line removed then added among the lines it leaves as they were', () => {
  assert.equal(
    getListDiff(
      '{\n  "goals": [],\n  "items": [1],\n  "fences": []\n}\n',
      '{\n  "goals": [],\n  "items": [2],\n  "fences": []\n}\n',
    ),
    '--- a/finish.json\n+++ b/finish.json\n@@ -1,5 +1,5 @@\n {\n   "goals": [],\n'
      + '-  "items": [1],\n+  "items": [2],\n   "fences": []\n }\n',
  );
});

test('marks a removed line and an added line at their own places', () => {
  assert.equal(
    getListDiff('a\nb\nc\n', 'b\nc\nd\n'),
    '--- a/finish.json\n+++ b/finish.json\n@@ -1,3 +1,3 @@\n-a\n b\n c\n+d\n',
  );
});

test('reads a text with no trailing newline as the same lines', () => {
  assert.equal(
    getListDiff('a\nb', 'a\nb\n'),
    '--- a/finish.json\n+++ b/finish.json\n@@ -1,2 +1,2 @@\n a\n b\n',
  );
});

test('writes both texts whole, marked as such, past a million cells of comparison', () => {
  const before = Array.from(Array(1000).keys(), (index) => `  "line ${ String(index) }",`);
  const after = before.slice(1);

  assert.equal(
    getListDiff(`${ before.join('\n') }\n`, `${ after.join('\n') }\n`),
    [
      '# finish.json is written whole on both sides, since comparing 1000 by 999 lines fills '
        + '1001000 cells, past the bound of 1000000',
      '--- a/finish.json',
      '+++ b/finish.json',
      '@@ -1,1000 +1,999 @@',
      ...before.map((line) => `-${ line }`),
      ...after.map((line) => `+${ line }`),
      '',
    ].join('\n'),
  );
});

test('compares texts line by line up to a million cells', () => {
  const before = Array.from(Array(999).keys(), (index) => `  "line ${ String(index) }",`);
  const after = ['  "first",', ...before.slice(1)];

  assert.equal(
    getListDiff(`${ before.join('\n') }\n`, `${ after.join('\n') }\n`),
    [
      '--- a/finish.json',
      '+++ b/finish.json',
      '@@ -1,999 +1,999 @@',
      `-${ before[0] ?? '' }`,
      '+  "first",',
      ...before.slice(1).map((line) => ` ${ line }`),
      '',
    ].join('\n'),
  );
});
