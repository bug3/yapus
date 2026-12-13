import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { getVersionProblems } from './get-version-problems.ts';

const ROOT = join(import.meta.dirname, '..', '..', '..');

// CI gives the base: a pull request's base commit, or a push's previous commit.
test('raises the version of each plugin whose reached files changed', () => {
  assert.deepEqual(getVersionProblems(ROOT, process.env.YAPUS_VERSIONS_BASE), []);
});
