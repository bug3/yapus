import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { SOURCE } from '../../../hooks/codex/package/resolve-plugins.ts';
import { machineRoot } from '../../../hooks/shared/store/layout/machine-store.ts';
import { makeLab } from '../fixtures/make-lab.ts';

test('an offline preview never activates the archive without the matching confirmation', (t) => {
  const lab = makeLab(t);
  const home = join(lab.root, 'home');
  const config = join(lab.root, 'claude');
  const command = join(SOURCE, 'hooks/codex/package/state/main.ts');
  const old = join(config, '.yapus/state/inline');
  const run = (...args: string[]) => spawnSync(process.execPath, [command, ...args], {
    cwd: lab.cwd, env: lab.env, encoding: 'utf8', timeout: 5000,
  });

  mkdirSync(old, { recursive: true });
  writeFileSync(join(old, 'launch-limit'), '1\n');
  const preview = run('preview', 'inline');

  assert.equal(preview.status, 0, preview.stderr);
  assert.equal(existsSync(join(home, '.yapus')), false);
  const digest = /"digest":"([0-9a-f]+)"/.exec(preview.stdout)?.[1];

  assert.ok(digest !== undefined);
  assert.equal(run('activate', 'inline', digest).status, 2);
  const switched = run('activate', 'inline', '--confirm', digest);

  assert.equal(switched.status, 0, switched.stderr);
  assert.notEqual(machineRoot(home), join(home, '.yapus'));
  const id = /"id":"([^"]+)"/.exec(switched.stdout)?.[1];

  assert.ok(id !== undefined);
  assert.equal(run('rollback', 'inline', '--confirm', id).status, 0);
  assert.equal(machineRoot(home), join(home, '.yapus'));
});

test('the rollback command prints the files written while the shared store was active', (t) => {
  const lab = makeLab(t);
  const home = join(lab.root, 'home');
  const config = join(lab.root, 'claude');
  const command = join(SOURCE, 'hooks/codex/package/state/main.ts');
  const old = join(config, '.yapus/state/inline');
  const run = (...args: string[]) => spawnSync(process.execPath, [command, ...args], {
    cwd: lab.cwd, env: lab.env, encoding: 'utf8', timeout: 5000,
  });

  mkdirSync(old, { recursive: true });
  writeFileSync(join(old, 'launch-limit'), '1\n');
  const digest = /"digest":"([0-9a-f]+)"/.exec(run('preview', 'inline').stdout)?.[1];

  assert.ok(digest !== undefined);
  const id = /"id":"([^"]+)"/.exec(run('activate', 'inline', '--confirm', digest).stdout)?.[1];

  assert.ok(id !== undefined);
  writeFileSync(join(machineRoot(home), 'state/inline/launch-limit'), '2\n');
  const restored = run('rollback', 'inline', '--confirm', id);

  assert.equal(restored.status, 0, restored.stderr);
  assert.deepEqual(JSON.parse(restored.stdout), {
    status: 'restored', config, origin: 'inline', stale: ['state/inline/launch-limit'],
  });
});
