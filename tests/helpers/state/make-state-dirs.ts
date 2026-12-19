import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { makeTempDir } from '../make-temp-dir.ts';
import { machinePaths } from '../store/machine-paths.ts';

// One plugin's directories as Claude Code lays them out: the home of the
// machine, its data directory under the configuration directory, the state
// directory its origin shares with the other plugins, and the environment a
// program of the plugin runs with. Plugins given one configuration directory
// share one state directory, and the plugins of one test share one home.
export interface StateDirs {
  readonly home: string;
  readonly configDirectory: string;
  readonly pluginDataDir: string;
  readonly stateDirectory: string;
  readonly env: NodeJS.ProcessEnv;
}

interface Plugin {
  readonly plugin: string;
  readonly origin: string;
  readonly configDirectory?: string;
}

const homes = new WeakMap<TestContext, string>();

// Makes the home of the test on its first call, the configuration directory,
// a temporary one unless given, and the plugin's data directory in it, removed
// when the test ends. The state directory is left to the program that writes
// it first, as on a machine.
export function makeStateDirs(t: TestContext, plugin: Plugin): StateDirs {
  const home = homes.get(t) ?? makeTempDir(t);
  const configDirectory = plugin.configDirectory ?? join(makeTempDir(t), '.claude');
  const dataDirName = `${ plugin.plugin }-${ plugin.origin }`;
  const pluginDataDir = join(configDirectory, 'plugins', 'data', dataDirName);

  homes.set(t, home);
  mkdirSync(pluginDataDir, { recursive: true });

  return {
    home,
    configDirectory,
    pluginDataDir,
    stateDirectory: machinePaths({ home, configDirectory, origin: plugin.origin }).claudeState,
    env: {
      ...process.env,
      HOME: home,
      CLAUDE_CONFIG_DIR: configDirectory,
      CLAUDE_PLUGIN_DATA: pluginDataDir,
    },
  };
}
