import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { test } from 'node:test';
import { makeStateDirs } from '../../../../../helpers/state/make-state-dirs.ts';

const HOOKS = join(import.meta.dirname, '../../../../../../hooks');
const MAIN = join(HOOKS, 'claude/orchestra/hybrid/lines/main.ts');
const PLUGIN = { plugin: 'orchestra', origin: 'inline' } as const;

for (const place of ['discussion', 'write-plan', 'run', 'direction', 'hunt']) {
  test(`prints nothing for ${ place } with the mode off by default`, (t) => {
    const { pluginDataDir, env } = makeStateDirs(t, PLUGIN);
    const run = spawnSync(process.execPath, [MAIN, pluginDataDir, 's1', place], {
      env, encoding: 'utf8', timeout: 10000,
    });

    assert.deepEqual([run.status, run.stdout, run.stderr], [0, '', '']);
  });
}
