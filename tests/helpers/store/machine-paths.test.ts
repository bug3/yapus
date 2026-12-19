import assert from 'node:assert/strict';
import { test } from 'node:test';
import { machinePaths } from './machine-paths.ts';

test('puts the state of an origin under the configuration', () => {
  assert.deepEqual(
    machinePaths({ configDirectory: '/c/.claude', origin: 'yapus' }),
    { claudeState: '/c/.claude/.yapus/state/yapus' },
  );
});
