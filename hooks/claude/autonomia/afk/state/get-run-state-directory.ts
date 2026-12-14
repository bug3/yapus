import { accessSync, constants, readFileSync, statSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { getFirstLine } from '../../../../shared/get-first-line.ts';
import {
  resolveStateDirectory,
  type StateDirectory,
} from '../../../../shared/state/resolve-state-directory.ts';
import { getActiveMarkerPath } from '../../../shared/afk/state/get-run-state-path.ts';

const MISSING = 'ENOENT';
const LINE_BREAK = '\n';

// The state directory a program of an afk run acts in: the one the marker
// that a run is active, in the plugin's data directory, names, which the run's
// start resolved and wrote there followed by a line break, so a program whose
// environment names another configuration directory still finds the run.
// Only with no marker is it resolved from the environment, as at a run's
// start. A marker that cannot be read, names no absolute directory, or names
// one that is not a readable directory makes it invalid.
export function getRunStateDirectory(
  pluginDataDir: string | undefined,
  env: NodeJS.ProcessEnv,
): StateDirectory {
  if (pluginDataDir === undefined || pluginDataDir === '') {
    return resolveStateDirectory(pluginDataDir, env);
  }

  const marker = getActiveMarkerPath(pluginDataDir);
  let text: string;

  try {
    text = readFileSync(marker, 'utf8');
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === MISSING) {
      return resolveStateDirectory(pluginDataDir, env);
    }

    return invalid(`cannot read ${ marker }: ${ getFirstLine(error) }`, marker);
  }

  const path = text.endsWith(LINE_BREAK) ? text.slice(0, -LINE_BREAK.length) : text;

  if (!isAbsolute(path) || path.includes(LINE_BREAK)) {
    return invalid(`${ marker } names no absolute state directory`, marker);
  }

  if (!isReadableDirectory(path)) {
    return invalid(`${ marker } names ${ path }, which is not a readable directory`, marker);
  }

  return { kind: 'resolved', path };
}

function isReadableDirectory(path: string): boolean {
  try {
    accessSync(path, constants.R_OK | constants.X_OK);

    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function invalid(why: string, marker: string): StateDirectory {
  return {
    kind: 'invalid',
    detail: `${ why }; fix it, or remove ${ marker } when no /afk run is active on this machine`,
  };
}
