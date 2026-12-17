import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { buildMarket } from '../../../hooks/codex/package/build-market.ts';
import { getDigest } from '../../../hooks/codex/package/get-digest.ts';
import { managePlugins } from '../../../hooks/codex/package/manage-plugins.ts';
import { plugin } from '../../../hooks/codex/package/resolve-plugins.ts';
import { installYapus } from '../fixtures/install-yapus.ts';
import { live, makeLab } from '../fixtures/make-lab.ts';

test('upgrades the selected installed version and preserves independent plugins', live, (t) => {
  const lab = makeLab(t);
  const directory = join(lab.root, 'market');
  const options = { cwd: lab.cwd, encoding: 'utf8', timeout: 15000, env: lab.env } as const;
  const name = 'ordo';

  buildMarket(directory);

  const manifest = join(directory, 'plugins/ordo/plugin.json');

  writeFileSync(manifest, readFileSync(manifest, 'utf8').replace(plugin(name).version, '0.1.0'));
  const seal = join(directory, 'yapus-build.json');

  const digest = getDigest(directory, 'yapus-build.json');

  writeFileSync(seal, JSON.stringify({ format: 1, digest }));
  execFileSync(lab.cli, ['plugin', 'marketplace', 'add', directory], options);
  execFileSync(lab.cli, ['plugin', 'add', 'ordo@yapus'], options);
  execFileSync(lab.cli, ['plugin', 'add', 'memento@yapus'], options);
  const cache = join(lab.codex, 'plugins/cache/yapus');

  assert.equal(existsSync(join(cache, 'ordo/0.1.0/plugin.json')), true);
  managePlugins(lab, { directory, action: 'upgrade', name });
  const expected = join(cache, name, plugin(name).version);

  assert.equal(existsSync(join(expected, 'plugin.json')), true);
  assert.ok(existsSync(join(cache, 'memento', plugin('memento').version, 'plugin.json')));
  assert.equal(getDigest(expected), getDigest(join(directory, 'plugins/ordo')));
});

test('leaves an edited market alone on upgrade and reports a damaged cache', live, (t) => {
  const lab = makeLab(t);
  const directory = installYapus(lab, 'memento');
  const name = 'memento';

  writeFileSync(join(directory, 'notes.md'), 'local');
  assert.throws(() => managePlugins(lab, { directory, action: 'upgrade', name }), /modified/);
  assert.equal(readFileSync(join(directory, 'notes.md'), 'utf8'), 'local');
  const installed = join(lab.codex, 'plugins/cache/yapus/memento', plugin(name).version);

  writeFileSync(join(installed, 'hooks.json'), '{}');
  assert.match(managePlugins(lab, { directory, action: 'doctor', name }).join(''), /differs/);
});
