import { join } from 'node:path';
import type { Harness } from '../store/layout/machine-store.ts';

// The directory of a project's session files, one directory per harness and
// month in it, under the directory the session was opened in and apart from
// the plans beside it.
export function getSessionsDirectory(projectRoot: string): string {
  return join(projectRoot, '.yapus', 'sessions');
}

// The directory of one harness's session files, one directory per month.
export function getHarnessDirectory(projectRoot: string, harness: Harness): string {
  return join(getSessionsDirectory(projectRoot), harness);
}

// The file in a harness directory of the session whose first logged prompt
// came at the ISO time: <YYYY-MM>/<DD>T<HH-MM-SS>Z_<id>.jsonl in UTC, the id
// as the harness wrote it, one JSON line per typed prompt. A listing sorts by
// time, and '_' is in neither the stamp nor the id.
export function getSessionPath(harnessDirectory: string, sessionId: string, time: string): string {
  const month = time.slice(0, 7);
  const stamp = `${ time.slice(8, 19).replaceAll(':', '-') }Z`;

  return join(harnessDirectory, month, `${ stamp }_${ sessionId }.jsonl`);
}
