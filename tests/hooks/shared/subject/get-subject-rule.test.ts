import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getSubjectRule } from '../../../../hooks/shared/subject/get-subject-rule.ts';

test('lists 200 scopes of 64 characters', () => {
  const words = [...Array(200).keys()].map((number) => String(number).padStart(64, 'a'));

  assert.match(getSubjectRule({ path: 'c/scopes.json', words }), / Scopes: a+0, .*a199; a new /);
});

test('names the catalog alone when it holds more than 200 scopes', () => {
  const words = [...Array(201).keys()].map((number) => `scope-${ String(number) }`);

  assert.match(getSubjectRule({ path: 'c/scopes.json', words }), / Scopes: those of c\/scopes\.json\.$/);
});

test('names the catalog alone when a scope is longer than 64 characters', () => {
  const words = ['api', 'b'.repeat(65)];

  assert.match(getSubjectRule({ path: 'c/scopes.json', words }), / Scopes: those of c\/scopes\.json\.$/);
});
