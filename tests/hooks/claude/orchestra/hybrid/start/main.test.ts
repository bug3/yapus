import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { test } from 'node:test';
import { spawnWithInput } from '../../../../../../hooks/shared/spawn/spawn-with-input.ts';
import { MODE } from '../../../../../../hooks/shared/settings/read-mode.ts';
import { writeSetting } from '../../../../../../hooks/shared/settings/write-setting.ts';
import { makeCodex } from '../../../../../helpers/codex/make-codex.ts';
import { makeStateDirs } from '../../../../../helpers/state/make-state-dirs.ts';

const HOOKS = join(import.meta.dirname, '../../../../../../hooks');
const MAIN = join(HOOKS, 'claude/orchestra/hybrid/start/main.ts');
const SWITCH = join(HOOKS, 'claude/orchestra/hybrid/switch/main.ts');
const PLUGIN = { plugin: 'orchestra', origin: 'inline' } as const;
const INPUT = JSON.stringify({ session_id: 's1', source: 'startup' });

test('gives no rules with the hybrid mode off', (t) => {
  const { env } = makeStateDirs(t, PLUGIN);
  const run = spawnWithInput(process.execPath, [MAIN], {
    input: INPUT, env, encoding: 'utf8', timeout: 10000,
  });

  assert.deepEqual([run.status, run.stdout, run.stderr], [0, '', '']);
});

test('gives the rules of hybrid on at startup until orchestra is off', (t) => {
  const { pluginDataDir, stateDirectory, env } = makeStateDirs(t, PLUGIN);
  const { bin } = makeCodex(t);
  const options = { env: { ...env, PATH: bin }, encoding: 'utf8', timeout: 10000 } as const;
  const on = spawnSync(process.execPath, [SWITCH, pluginDataDir, 's1', 'on', '--global'], options);
  const start = spawnWithInput(process.execPath, [MAIN], { ...options, input: INPUT });

  assert.match(on.stdout, /\n\nHybrid mode is on:/u);
  assert.match(start.stdout, /"hookEventName":"SessionStart".*"additionalContext":"Hybrid mode/u);

  writeSetting({ dataDir: stateDirectory, sessionId: 's1' }, MODE, {
    choice: 'off', isGlobal: false,
  });

  const run = spawnWithInput(process.execPath, [MAIN], { ...options, input: INPUT });

  assert.deepEqual([run.status, run.stdout, run.stderr], [0, '', '']);
});
