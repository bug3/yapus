import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { basename, join } from 'node:path';
import { test } from 'node:test';
import { ROSTER } from '../../../../hooks/claude/delegator/to-agent-type.ts';

const AGENTS = join(
  import.meta.dirname, '..', '..', '..', '..', 'plugins', 'orchestra', 'agents',
);

test('lets launch exactly the agent types the plugin defines', () => {
  const definedAgents = readdirSync(AGENTS).map((file) => basename(file, '.md')).sort();

  assert.deepEqual([...ROSTER], definedAgents);
});
