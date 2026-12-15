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
// start. A plugin data directory that is not absolute makes it invalid before
// the marker is read, so a start never writes a run state its readers refuse,
// and so does a marker that cannot be read, names no absolute directory, or
// names one that is not a readable directory.
export function getRunStateDirectory(
  pluginDataDir: string | undefined,
  env: NodeJS.ProcessEnv,
): StateDirectory {
  if (pluginDataDir === undefined || pluginDataDir === '') {
    return resolveStateDirectory(pluginDataDir, env);
  }

  if (!isAbsolute(pluginDataDir)) {
    return {
      kind: 'invalid',
      detail: `the plugin data directory ${ pluginDataDir } is not an absolute path; give the `
        + 'one Claude Code sets in CLAUDE_PLUGIN_DATA',
    };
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

  const path = parseMarker(text);

  if (path === undefined) {
    return invalid(`${ marker } names no absolute state directory`, marker);
  }

  if (!isReadableDirectory(path)) {
    return invalid(`${ marker } names ${ path }, which is not a readable directory`, marker);
  }

  return { kind: 'resolved', path };
}

// The absolute directory the marker's text names, one line with or without
// its line break, or undefined.
export function parseMarker(text: string): string | undefined {
  const path = text.endsWith(LINE_BREAK) ? text.slice(0, -LINE_BREAK.length) : text;

  return isAbsolute(path) && !path.includes(LINE_BREAK) ? path : undefined;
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
