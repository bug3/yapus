import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { getPluginOrderProblems } from './get-plugin-order-problems.ts';

const ROOT = join(import.meta.dirname, '..', '..', '..');

test('names the plugins in the order ordo, memento, orchestra, contextus, autonomia', () => {
  assert.deepEqual(getPluginOrderProblems(ROOT), []);
});
