import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { machinePaths } from './machine-paths.ts';

test('puts the state of an origin under the default profile for <home>/.claude', () => {
  assert.deepEqual(
    machinePaths({ home: '/h', configDirectory: '/h/.claude', origin: 'yapus' }),
    { claudeState: '/h/.yapus/user-data/state/claude/default/yapus' },
  );
});

test('puts the state of another configuration under the sha256 of its path', () => {
  const profile = createHash('sha256').update('/c/.claude').digest('hex');

  assert.deepEqual(
    machinePaths({ home: '/h', configDirectory: '/c/.claude', origin: 'yapus' }),
    { claudeState: `/h/.yapus/user-data/state/claude/${ profile }/yapus` },
  );
});
