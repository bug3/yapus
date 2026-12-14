import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { getPromptPath } from '../../../shared/afk/state/get-run-state-path.ts';

// The handover as the prompt hook took it: the ISO time, the prompt as typed,
// the directory the session was opened in, which the skill's shell line
// cannot see, the start's work root, present only when it is another
// directory, and the person's decision record directory the hook resolved,
// undefined when the environment names none. An absent value is left out of
// the file.
export interface PromptFile {
  readonly time: string;
  readonly prompt: string;
  readonly projectRoot: string;
  readonly workRoot?: string;
  readonly recordDirectory: string | undefined;
}

const STAGING_SUFFIX = '.new';
// A prompt can hold a pasted secret: the file stays the person's alone.
const PRIVATE_FILE_MODE = 0o600;

// Writes the session's prompt file in the plugin's data directory and returns
// its path. The text goes to a
// file beside it that is renamed over it, so the start of a run that waits
// for the file never reads half of it.
export function writePromptFile(
  pluginDataDir: string,
  sessionId: string,
  file: PromptFile,
): string {
  const path = getPromptPath(pluginDataDir, sessionId);
  const staging = `${ path }.${ String(process.pid) }${ STAGING_SUFFIX }`;

  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(staging, `${ JSON.stringify(file) }\n`, { mode: PRIVATE_FILE_MODE });
  renameSync(staging, path);

  return path;
}
