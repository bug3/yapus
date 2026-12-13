import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { getRunStatePath } from '../../../shared/afk/state/get-run-state-path.ts';
import type { RunState } from '../../../shared/afk/state/read-run-state.ts';

const STAGING_SUFFIX = '.new';

// Writes the session's run state as JSON, creating the sessions directory,
// and returns its path. An absent value is left out of the file. The text
// goes to a file beside it that is renamed over it, so a hook that reads the
// state while another writes it sees the old state or the new one, never a
// half-written one; the process id keeps two writers' files apart.
export function writeRunState(dataDir: string, sessionId: string, state: RunState): string {
  const path = getRunStatePath(dataDir, sessionId);
  const staging = `${ path }.${ String(process.pid) }${ STAGING_SUFFIX }`;

  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(staging, `${ JSON.stringify(state, undefined, 2) }\n`);
  renameSync(staging, path);

  return path;
}
