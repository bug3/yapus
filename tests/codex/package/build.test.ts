import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { buildMarket, hookTable } from '../../../hooks/codex/package/build-market.ts';
import { resolvePlugins } from '../../../hooks/codex/package/resolve-plugins.ts';
import { makeTempDir } from '../../helpers/make-temp-dir.ts';

const NAMES = ['ordo', 'memento', 'orchestra', 'contextus', 'autonomia'] as const;

test('builds five closed plugin trees twice from the Claude version source', (t) => {
  const root = makeTempDir(t);
  const a = join(root, 'one');
  const b = join(root, 'two');

  buildMarket(a);
  buildMarket(b);

  assert.deepEqual(contents(a), contents(b));
  assert.deepEqual(readdirSync(join(a, 'plugins')).sort(), [...NAMES].sort());
  assert.ok(existsSync(join(a, '.agents/plugins/marketplace.json')));
  assert.ok(NAMES.every((name) => hasVersion(join(a, 'plugins', name), name)));
  assert.equal(existsSync(join(a, 'plugins/ordo/hooks/claude')), false);
  assert.equal(existsSync(join(a, 'plugins/memento/standards')), false);
  assert.throws(() => {
    buildMarket(a);
  }, /exist/);
});

test('builds the marketplace and its five packages through npm run codex', (t) => {
  const root = makeTempDir(t);
  const market = join(root, 'marketplaces/codex');
  // The update notice off keeps npm off the network; a home and cache of its own keep npm's
  // files inside the test's directory.
  const result = spawnSync('npm', ['run', 'codex', '--', 'build', market], {
    cwd: join(import.meta.dirname, '../../..'),
    env: {
      PATH: process.env.PATH,
      HOME: join(root, 'home'),
      npm_config_cache: join(root, 'cache'),
      npm_config_update_notifier: 'false',
    },
    encoding: 'utf8',
    timeout: 60_000,
  });

  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(readdirSync(market), ['current']);
  const current = join(market, 'current');
  const manifest = readFileSync(join(current, '.agents/plugins/marketplace.json'), 'utf8');

  assert.deepEqual(JSON.parse(manifest), {
    name: 'yapus',
    plugins: NAMES.map((name) => ({
      name, source: { source: 'local', path: `./plugins/${ name }` },
    })),
  });
  assert.deepEqual(readdirSync(join(current, 'plugins')).sort(), [...NAMES].sort());
  assert.ok(NAMES.every((name) => hasVersion(join(current, 'plugins', name), name)));
});

test('gives an event the timeout, failure policy and suffix its entry sets', () => {
  const command = 'node "${PLUGIN_ROOT}/hooks/x/main.ts"';
  const table = hookTable({
    hook: 'hooks/x/main.ts', events: ['PreToolUse', 'Stop'], files: [],
    handlers: {
      PreToolUse: { timeout: 60, onFailure: 'block', suffix: '|| exit 0' },
      Stop: { timeout: 3600 },
    },
  });

  assert.deepEqual(table.PreToolUse, [{ hooks: [{
    type: 'command', command: `${ command } || exit 0`, timeout: 60, onFailure: 'block',
    additionalContextLimit: 6000,
  }] }]);
  assert.deepEqual(table.Stop, [{ hooks: [{ type: 'command', command, timeout: 3600 }] }]);
  assert.deepEqual(table.SessionEnd, [{ hooks: [{ type: 'command', command, timeout: 3 }] }]);
  assert.deepEqual(table.UserPromptSubmit, [{ hooks: [{
    type: 'command', command, timeout: 10, additionalContextLimit: 6000,
  }] }]);
  assert.throws(() => hookTable({
    hook: 'hooks/x/main.ts', events: [], files: [], handlers: { Stop: { timeout: 1 } },
  }), /unregistered events: Stop/);
});

test('resolves dependencies once for an individual or the whole suite', () => {
  assert.deepEqual(resolvePlugins('ordo'), ['ordo']);
  assert.deepEqual(resolvePlugins('orchestra'), ['orchestra']);
  assert.deepEqual(resolvePlugins('memento'), ['memento']);
  assert.deepEqual(resolvePlugins('contextus'), ['orchestra', 'memento', 'contextus']);
  assert.deepEqual(resolvePlugins('autonomia'), [
    'orchestra', 'memento', 'contextus', 'autonomia',
  ]);
  assert.deepEqual(resolvePlugins('yapus'), NAMES);
  assert.throws(() => resolvePlugins('../x'), /unknown/);
});

function contents(root: string): string[] {
  return readdirSync(root, { recursive: true, encoding: 'utf8' }).sort().map((path) => {
    const file = join(root, path);
    const entry = lstatSync(file);

    assert.equal(entry.isSymbolicLink(), false);

    return JSON.stringify([path, entry.mode, entry.isFile() ? readFileSync(file, 'utf8') : '']);
  });
}

function hasVersion(directory: string, name: string): boolean {
  const source = join(import.meta.dirname, '../../../plugins', name, '.claude-plugin/plugin.json');
  const version = /"version": "([^"]+)"/.exec(readFileSync(source, 'utf8'))?.[1];

  return version !== undefined && readFileSync(join(directory, 'plugin.json'), 'utf8')
    .includes(`"version": "${ version }"`);
}
