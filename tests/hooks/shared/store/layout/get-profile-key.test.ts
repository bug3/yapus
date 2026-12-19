import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getProfileKey } from '../../../../../hooks/shared/store/layout/get-profile-key.ts';

test('names the default home default', () => {
  assert.equal(getProfileKey('/h/.claude', '/h/.claude'), 'default');
});

test('names another home by the sha256 of its path', () => {
  assert.match(getProfileKey('/h/work', '/h/.claude'), /^[0-9a-f]{64}$/u);
});

test('gives two homes two keys', () => {
  assert.notEqual(getProfileKey('/h/a', '/h/.claude'), getProfileKey('/h/b', '/h/.claude'));
});
