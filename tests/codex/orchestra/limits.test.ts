import assert from 'node:assert/strict';
import { test } from 'node:test';
import { limits } from '../../../hooks/shared/orchestra/limits.ts';
import { sumLines } from '../../../hooks/shared/orchestra/sum-lines.ts';

test('shares return, hunt and per-item limits with Claude', () => {
  assert.equal(limits.returnCharacters, 12000);
  assert.equal(limits.huntLines, 333);
  assert.equal(limits.reviewAllowance, 3);
  assert.equal(sumLines('333\t1\tsrc/cache.ts\0' + '400\t1\ttests/ignored.ts\0'), 334);
});
