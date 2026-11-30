import { join } from 'node:path';

// The run's files for the person in its run directory: the finish list, the
// last finish check, the run's rows, the copies the guard made, the diffs a
// review judges, the report and the restore point's refs.
export const RUN_FILES = {
  finish: 'finish.json',
  results: 'finish-results.json',
  record: 'record.jsonl',
  backups: 'backups',
  judge: 'judge',
  report: 'return.md',
  refs: 'refs.json',
} as const;

// The ignore file of the directory of runs, which keeps every run out of
// git, and its text.
export const IGNORE_FILE = '.gitignore';

export const IGNORE_ALL = '*\n';

// The directory of a project's run directories, one directory per month,
// under the directory the session was opened in.
export function getAfkDirectory(projectRoot: string): string {
  return join(projectRoot, '.yapus', 'afk');
}

// The id of the run started at the ISO time: <YYYY-MM-DD>T<HH-MM-SS>Z in UTC.
export function getRunId(time: string): string {
  return `${ time.slice(0, 10) }T${ getClock(time) }`;
}

// The run directory of the session's run started at the ISO time:
// <YYYY-MM>/<DD>T<HH-MM-SS>Z_<sessionId> in UTC. A listing sorts by time,
// and '_' is in neither the stamp nor the id.
export function getRunDirectory(projectRoot: string, sessionId: string, time: string): string {
  const month = time.slice(0, 7);
  const stamp = `${ time.slice(8, 10) }T${ getClock(time) }`;

  return join(getAfkDirectory(projectRoot), month, `${ stamp }_${ sessionId }`);
}

function getClock(time: string): string {
  return `${ time.slice(11, 19).replaceAll(':', '-') }Z`;
}
