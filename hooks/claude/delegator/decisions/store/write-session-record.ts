import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { getSessionRecordPath } from '../../../shared/decisions/store/get-session-record-path.ts';

const STAGING_SUFFIX = '.new';

// Writes the record directory a hook resolved to the session's file as
// {"recordDirectory": <directory>}, creating the sessions directory, so a
// program the main agent runs reads it there instead of resolving its own.
// The text goes to a file beside it that is renamed over it, so a reader sees
// the old file or the new one, never half of one. A write failure throws; a
// failed rename removes the file it would have renamed first.
export function writeSessionRecord(
  dataDir: string,
  sessionId: string,
  recordDirectory: string,
): void {
  const path = getSessionRecordPath(dataDir, sessionId);
  const staging = `${ path }.${ String(process.pid) }${ STAGING_SUFFIX }`;

  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(staging, `${ JSON.stringify({ recordDirectory }, undefined, 2) }\n`);

  try {
    renameSync(staging, path);
  } catch (error) {
    rmSync(staging, { force: true });

    throw error;
  }
}
