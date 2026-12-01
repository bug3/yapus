import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hashText } from '../../../../../../hooks/claude/delegator/afk/record/hash-text.ts';

test('gives the SHA-256 of the text in hex', () => {
  assert.equal(
    hashText('abc'),
    'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
  );
});
