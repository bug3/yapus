import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { basename, join } from 'node:path';
import { test } from 'node:test';
import { AGENT_PLUGIN, ROSTER } from '../../../../hooks/claude/delegator/to-agent-type.ts';

const AGENTS = join(
  import.meta.dirname, '..', '..', '..', '..', 'plugins', AGENT_PLUGIN, 'agents',
);

test('lets launch exactly the agent types the plugin defines', () => {
  const definedAgents = readdirSync(AGENTS).map((file) => basename(file, '.md')).sort();

  assert.deepEqual([...ROSTER], definedAgents);
});
