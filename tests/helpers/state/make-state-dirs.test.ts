import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { makeTempDir } from '../make-temp-dir.ts';
import { machinePaths } from '../store/machine-paths.ts';
import { makeStateDirs } from './make-state-dirs.ts';

test('makes a data directory named <plugin>-<origin> under a temporary configuration', (t) => {
  const dirs = makeStateDirs(t, { plugin: 'memento', origin: 'inline' });

  assert.deepEqual(
    [
      dirs.configDirectory.startsWith(tmpdir()),
      dirs.pluginDataDir,
      readdirSync(dirs.pluginDataDir),
    ],
    [true, join(dirs.configDirectory, 'plugins', 'data', 'memento-inline'), []],
  );
});

test('names the state directory of the origin and leaves it unmade', (t) => {
  const dirs = makeStateDirs(t, { plugin: 'orchestra', origin: 'yapus' });

  assert.deepEqual(
    [dirs.stateDirectory, existsSync(dirs.stateDirectory)],
    [machinePaths({ ...dirs, origin: 'yapus' }).claudeState, false],
  );
});

test('gives an environment naming the home, the configuration and the data directory', (t) => {
  const dirs = makeStateDirs(t, { plugin: 'orchestra', origin: 'inline' });

  assert.deepEqual(
    [dirs.env.HOME, dirs.env.CLAUDE_CONFIG_DIR, dirs.env.CLAUDE_PLUGIN_DATA, dirs.env.PATH],
    [dirs.home, dirs.configDirectory, dirs.pluginDataDir, process.env.PATH],
  );
});

test('gives each test a home of its own, apart from the home of the run', async (t) => {
  const homes: string[] = [];

  for (const name of ['first', 'second']) {
    await t.test(name, (subtest) => {
      const { home } = makeStateDirs(subtest, { plugin: 'memento', origin: 'inline' });

      homes.push(home);
      assert.deepEqual([home.startsWith(tmpdir()), existsSync(home)], [true, true]);
    });
  }

  assert.deepEqual(
    [homes.length, new Set(homes).size, homes.includes(process.env.HOME ?? '')],
    [2, 2, false],
  );
});

test('gives the plugins of one test one home', (t) => {
  const configDirectory = makeTempDir(t);
  const orchestra = makeStateDirs(t, { plugin: 'orchestra', origin: 'inline', configDirectory });
  const memento = makeStateDirs(t, { plugin: 'memento', origin: 'inline', configDirectory });
  const other = makeStateDirs(t, { plugin: 'memento', origin: 'yapus' });

  assert.deepEqual(
    [memento.home, other.home, memento.env.HOME, other.env.HOME],
    [orchestra.home, orchestra.home, orchestra.home, orchestra.home],
  );
});

test('gives two plugins of one configuration one state directory', (t) => {
  const configDirectory = makeTempDir(t);
  const orchestra = makeStateDirs(t, { plugin: 'orchestra', origin: 'inline', configDirectory });
  const memento = makeStateDirs(t, { plugin: 'memento', origin: 'inline', configDirectory });

  assert.deepEqual(
    [orchestra.stateDirectory, memento.stateDirectory, memento.pluginDataDir],
    [
      machinePaths({ home: orchestra.home, configDirectory, origin: 'inline' }).claudeState,
      machinePaths({ home: orchestra.home, configDirectory, origin: 'inline' }).claudeState,
      join(configDirectory, 'plugins', 'data', 'memento-inline'),
    ],
  );
});

test('removes the home and the configuration directory it made when the test ends', async (t) => {
  let home = '';
  let configDirectory = '';

  await t.test('makes the directories', (subtest) => {
    ({ home, configDirectory } = makeStateDirs(subtest, { plugin: 'memento', origin: 'inline' }));
  });

  assert.deepEqual([existsSync(home), existsSync(configDirectory)], [false, false]);
});
