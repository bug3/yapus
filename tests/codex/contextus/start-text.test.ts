import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { execWithInput } from '../../../hooks/shared/spawn/spawn-with-input.ts';
import { SOURCE } from '../../../hooks/codex/package/resolve-plugins.ts';
import { makeLab } from '../fixtures/make-lab.ts';

test('the session start text points to the dive and bans no web search', (t) => {
  const lab = makeLab(t);
  const root = join(lab.root, 'plugin');

  mkdirSync(root);
  writeFileSync(join(root, 'yapus.json'),
    JSON.stringify({ name: 'contextus', version: '1', dependencies: [], format: 1 }));
  const output = execWithInput(process.execPath, [join(SOURCE, 'hooks/codex/contextus/main.ts')], {
    cwd: lab.cwd, env: { ...lab.env, PLUGIN_ROOT: root }, encoding: 'utf8', timeout: 10000,
    input: JSON.stringify({ hook_event_name: 'SessionStart', cwd: lab.cwd, session_id: 'start' }),
  });

  assert.match(output,
    /Use contextus:deep-dive for repository and web evidence\./);
  assert.doesNotMatch(output, /disabled/i);
});
