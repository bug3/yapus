import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  buildCurrent, buildMarket, currentMarket,
} from '../../../hooks/codex/package/build-market.ts';
import { getDigest } from '../../../hooks/codex/package/get-digest.ts';
import { managePlugins } from '../../../hooks/codex/package/manage-plugins.ts';
import { refreshMarket } from '../../../hooks/codex/package/refresh-market.ts';
import { plugin, resolvePlugins } from '../../../hooks/codex/package/resolve-plugins.ts';
import { makeTempDir } from '../../helpers/make-temp-dir.ts';
import { installYapus } from '../fixtures/install-yapus.ts';
import { live, makeLab } from '../fixtures/make-lab.ts';

test('upgrades the selected installed version and preserves independent plugins', live, (t) => {
  const lab = makeLab(t);
  const directory = join(lab.root, 'market');
  const options = { cwd: lab.cwd, encoding: 'utf8', timeout: 15000, env: lab.env } as const;
  const name = 'ordo';

  buildOlder(directory);
  execFileSync(lab.cli, ['plugin', 'marketplace', 'add', currentMarket(directory)], options);
  execFileSync(lab.cli, ['plugin', 'add', 'ordo@yapus'], options);
  execFileSync(lab.cli, ['plugin', 'add', 'memento@yapus'], options);
  const cache = join(lab.codex, 'plugins/cache/yapus');

  assert.equal(existsSync(join(cache, 'ordo/0.1.0/plugin.json')), true);
  managePlugins(lab, { directory, action: 'upgrade', name });
  const expected = join(cache, name, plugin(name).version);

  assert.equal(existsSync(join(expected, 'plugin.json')), true);
  assert.ok(existsSync(join(cache, 'memento', plugin('memento').version, 'plugin.json')));
  assert.equal(getDigest(expected), getDigest(join(currentMarket(directory), 'plugins/ordo')));
});

test('leaves an edited market alone on upgrade and reports a damaged cache', live, (t) => {
  const lab = makeLab(t);
  const directory = installYapus(lab, 'memento');
  const name = 'memento';

  const notes = join(currentMarket(directory), 'notes.md');

  writeFileSync(notes, 'local');
  assert.throws(() => managePlugins(lab, { directory, action: 'upgrade', name }), /modified/);
  assert.equal(readFileSync(notes, 'utf8'), 'local');
  const installed = join(lab.codex, 'plugins/cache/yapus/memento', plugin(name).version);

  writeFileSync(join(installed, 'hooks.json'), '{}');
  assert.match(managePlugins(lab, { directory, action: 'doctor', name }).join(''), /differs/);
});

// A refresh stopped after each of its renames leaves current/ standing, and a
// rerun finishes it: current/ equals a fresh build, previous/<uuid>/ the
// earlier market.
test('finishes a refresh stopped after any rename and keeps current standing', (t) => {
  const root = makeTempDir(t);
  const older = join(root, 'older');
  const fresh = join(root, 'fresh');

  buildOlder(older);
  buildMarket(fresh);
  const earlier = getDigest(currentMarket(older));
  const renames = 14;

  for (let stop = 1; stop <= renames; stop++) {
    const directory = join(root, `market-${ String(stop) }`);
    let count = 0;

    cpSync(older, directory, { recursive: true });
    assert.throws(() => refreshMarket(directory, (from, to) => {
      renameSync(from, to);
      count += 1;

      if (count === stop) {
        throw new Error('stopped');
      }
    }), /stopped/);
    assert.ok(existsSync(currentMarket(directory)), `stop ${ String(stop) }`);

    const previous = refreshMarket(directory);
    const [id] = readdirSync(join(directory, 'previous'));

    // Stopped after its last rename, the refresh was done; the rerun finds
    // nothing to finish.
    assert.equal(previous, stop === renames ? undefined : join(directory, 'previous', String(id)));
    assert.equal(getDigest(currentMarket(directory)), getDigest(fresh));
    assert.equal(getDigest(join(directory, 'previous', String(id))), earlier);
    assert.deepEqual(readdirSync(join(directory, 'next')), []);
  }
});

test('leaves the market as it was when the rebuild equals it', (t) => {
  const directory = join(makeTempDir(t), 'market');

  buildCurrent(directory);
  const before = getDigest(currentMarket(directory));

  assert.equal(refreshMarket(directory), undefined);
  assert.equal(getDigest(currentMarket(directory)), before);
  assert.equal(existsSync(join(directory, 'previous')), false);
});

test('moves a plugin the rebuild no longer holds into previous', (t) => {
  const root = makeTempDir(t);
  const directory = join(root, 'market');
  const fresh = join(root, 'fresh');
  const current = currentMarket(directory);
  const manifest = join(current, '.agents/plugins/marketplace.json');

  buildMarket(fresh);
  buildOlder(directory);
  cpSync(join(current, 'plugins/ordo'), join(current, 'plugins/retired'), { recursive: true });
  writeFileSync(manifest, JSON.stringify({
    name: 'yapus', plugins: [...resolvePlugins('yapus'), 'retired'].map((name) => ({
      name, source: { source: 'local', path: `./plugins/${ name }` },
    })),
  }));
  writeFileSync(join(current, 'yapus-build.json'),
    JSON.stringify({ format: 1, digest: getDigest(current, 'yapus-build.json') }));

  const previous = String(refreshMarket(directory));

  assert.equal(getDigest(current), getDigest(fresh));
  assert.ok(existsSync(join(previous, 'plugins/retired/plugin.json')));
});

// A market directory whose current/ holds ordo at 0.1.0, sealed again.
function buildOlder(directory: string): void {
  buildCurrent(directory);
  const current = currentMarket(directory);
  const manifest = join(current, 'plugins/ordo/plugin.json');

  writeFileSync(manifest, readFileSync(manifest, 'utf8').replace(plugin('ordo').version, '0.1.0'));
  writeFileSync(join(current, 'yapus-build.json'),
    JSON.stringify({ format: 1, digest: getDigest(current, 'yapus-build.json') }));
}
