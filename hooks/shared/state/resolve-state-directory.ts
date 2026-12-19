import { basename, isAbsolute, join } from 'node:path';
import { machineRoot } from '../store/layout/machine-store.ts';
import { getConfigDirectory } from './get-config-directory.ts';

// The directory the plugins share their settings and records in, taken from
// a plugin's data directory: resolved with its absolute path, unconfigured
// when there is none to take, or invalid with why it cannot be taken.
export type StateDirectory =
  | { readonly kind: 'resolved'; readonly path: string }
  | { readonly kind: 'unconfigured' }
  | { readonly kind: 'invalid'; readonly detail: string };

// The invalid case, which an entry program reports through its own failure
// path in place of its input.
export type InvalidState = Extract<StateDirectory, { readonly kind: 'invalid' }>;

// The plugins that share the state directory. A data directory of any other
// name, such as a test's temporary yapus-* directory, resolves to invalid,
// never into a real configuration directory.
const PLUGINS = ['orchestra', 'memento', 'contextus', 'autonomia'] as const;
// Claude Code names a plugin's data directory <plugin>-<origin>: inline for
// a load by plugin directory, the marketplace's name for an install, with
// letters of both cases, digits, _ and - kept.
const DATA_DIR_NAME = new RegExp(
  `^(?:${ PLUGINS.join('|') })-([A-Za-z0-9_][A-Za-z0-9_-]*)$`,
  'u',
);
const GIVE_DATA_DIR = 'give the one Claude Code sets in CLAUDE_PLUGIN_DATA';

// Why there is no state directory when it is unconfigured, for the programs
// that name the case.
export const NO_STATE_DIRECTORY = 'no state directory: CLAUDE_PLUGIN_DATA is not set, or '
  + 'neither CLAUDE_CONFIG_DIR nor HOME is';

// What the person does then.
export const SET_STATE_DIRECTORY = 'set CLAUDE_CONFIG_DIR or HOME, or reinstall the plugin';

// The state directory of a plugin's data directory, CLAUDE_PLUGIN_DATA:
// <config>/.yapus/state/<origin>, with the configuration directory of
// getConfigDirectory. Unconfigured when the data directory is unset or
// empty, or no configuration directory is set; invalid when either is
// relative or the data directory's name is not <plugin>-<origin>.
export function resolveStateDirectory(
  pluginDataDir: string | undefined,
  env: NodeJS.ProcessEnv,
): StateDirectory {
  const configDirectory = getConfigDirectory(env);

  if (pluginDataDir === undefined || pluginDataDir === '' || configDirectory === undefined) {
    return { kind: 'unconfigured' };
  }

  if (!isAbsolute(configDirectory)) {
    return invalid(`the configuration directory ${ configDirectory } is not an absolute path; `
      + 'set CLAUDE_CONFIG_DIR, or HOME when it is unset, to an absolute path');
  }

  if (!isAbsolute(pluginDataDir)) {
    return invalid(`the plugin data directory ${ pluginDataDir } is not an absolute path; ${
      GIVE_DATA_DIR }`);
  }

  const origin = DATA_DIR_NAME.exec(basename(pluginDataDir))?.[1];

  if (origin === undefined) {
    return invalid(`the plugin data directory ${ pluginDataDir } is not named `
      + `<plugin>-<origin> for one of ${ PLUGINS.slice(0, -1).join(', ') } or `
      + `${ String(PLUGINS.at(-1)) }; ${ GIVE_DATA_DIR }`);
  }

  const root = machineRoot(env.HOME ?? '', configDirectory);

  return { kind: 'resolved', path: join(root, 'state', origin) };
}

function invalid(detail: string): StateDirectory {
  return { kind: 'invalid', detail };
}
