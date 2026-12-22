import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { test } from 'node:test';
import { makeCodex } from '../../../../../helpers/codex/make-codex.ts';
import { makeStateDirs } from '../../../../../helpers/state/make-state-dirs.ts';

const HOOKS = join(import.meta.dirname, '../../../../../../hooks');
const MAIN = join(HOOKS, 'claude/orchestra/hybrid/switch/main.ts');
const PLUGIN = { plugin: 'orchestra', origin: 'inline' } as const;

test('keeps a session on over a global off even when Codex is blocked', (t) => {
  const { pluginDataDir, stateDirectory, env } = makeStateDirs(t, PLUGIN);
  const { bin } = makeCodex(t, { account: 'signed-out' });
  const options = { env: { ...env, PATH: bin }, encoding: 'utf8', timeout: 10000 } as const;
  const args = [MAIN, pluginDataDir, 's1'];
  const session = join(stateDirectory, 'sessions', 's1', 'orchestra', 'hybrid');
  const global = join(stateDirectory, 'global', 'orchestra', 'hybrid');
  const on = spawnSync(process.execPath, [...args, 'on'], options);
  const off = spawnSync(process.execPath, [...args, 'off', '--global'], options);
  const show = spawnSync(process.execPath, args, options);

  assert.deepEqual([on.status, off.status, show.status], [0, 0, 0]);
  assert.equal(on.stdout, `wrote ${ session }; this session's hybrid mode is on (session)\n`
    + 'Codex is not signed in; run codex login\n'
    + 'The mode waits for Codex: turn it on again once Codex is back.\n');
  assert.equal(off.stdout, `wrote ${ global }; this session's hybrid mode is on (session)\n`);
  assert.equal(show.stdout, 'hybrid: on (session)\nCodex is not signed in; run codex login\n');
});
