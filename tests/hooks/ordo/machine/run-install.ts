import { type SpawnSyncReturns, spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import {
  getEnvWithoutCompileCache,
} from '../../../helpers/compile-cache/get-env-without-compile-cache.ts';
import { copyPlugin, getPluginCopy } from '../../../helpers/plugin/copy-plugin.ts';
import { makeTempDir } from '../../../helpers/make-temp-dir.ts';
import { getGitEnv } from '../../../helpers/run-git.ts';

interface InstallOptions {
  readonly arrange?: (home: string) => void;
  readonly arrangePlugin?: (root: string) => void;
  readonly plugin?: string;
  readonly extraEnv?: NodeJS.ProcessEnv;
}

const SUBPROCESS_TIMEOUT_MS = 20000;

// Runs the program ordo/machine in mode from a copy of the plugin with its links
// followed, as an installed plugin is, and a temporary HOME that arrange may
// fill first and arrangePlugin may change the plugin copy. The copy is plugin
// when given, else a copy of the test's own when arrangePlugin is given, else
// the one the test process shares; a test that changes its copy after the
// install passes one of its own as plugin. The environment has no GIT_*
// variable of the caller, no CLAUDE_CONFIG_DIR and no NODE_COMPILE_CACHE, the
// global git config is the file .gitconfig in the home, and extraEnv comes
// last.
// Returns the plugin copy, the home and the run.
export function runInstall(
  t: TestContext,
  mode: string,
  { arrange, arrangePlugin, plugin, extraEnv = {} }: InstallOptions = {},
): {
  readonly root: string;
  readonly home: string;
  readonly installRun: SpawnSyncReturns<string>;
} {
  const home = join(makeTempDir(t), 'home');
  const root = plugin ?? (arrangePlugin === undefined ? getPluginCopy() : makePluginCopy(t));

  mkdirSync(home);
  arrange?.(home);
  arrangePlugin?.(root);

  return { root, home, installRun: spawnInstall({ root, home, mode, extraEnv }) };
}

// A plugin copy of the test's own, removed when the test ends. Returns its root.
export function makePluginCopy(t: TestContext): string {
  const root = join(makeTempDir(t), 'plugin');

  copyPlugin(root);

  return root;
}

// The install of the plugin copy at root into home, in mode.
export function spawnInstall(
  { root, home, mode, extraEnv = {} }: {
    readonly root: string;
    readonly home: string;
    readonly mode: string;
    readonly extraEnv?: NodeJS.ProcessEnv;
  },
): SpawnSyncReturns<string> {
  return spawnSync(
    'bash',
    [join(root, 'runtime', 'run.sh'), 'ordo/machine', root, mode],
    {
      encoding: 'utf8',
      env: makeEnv(home, extraEnv),
      timeout: SUBPROCESS_TIMEOUT_MS,
    },
  );
}

// No CLAUDE_CONFIG_DIR of the caller either: the install reads the home's
// default configuration directory unless extraEnv names one.
export function makeEnv(home: string, extraEnv: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  const inherited = Object.entries(getGitEnv(getEnvWithoutCompileCache(process.env)))
    .filter(([name]) => name !== 'CLAUDE_CONFIG_DIR');

  return {
    ...Object.fromEntries(inherited),
    HOME: home,
    GIT_CONFIG_GLOBAL: join(home, '.gitconfig'),
    ...extraEnv,
  };
}
