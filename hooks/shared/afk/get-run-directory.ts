import { basename, dirname, join, resolve } from 'node:path';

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

// The harness folder of the run directories under the directory of runs.
export const RUN_HARNESS = 'claude';

const PARENT = '..';

// The directory of a project's run directories, one directory per harness,
// month and session, under the directory the session was opened in.
export function getAfkDirectory(projectRoot: string): string {
  return join(projectRoot, '.yapus', 'afk');
}

// The id of the run started at the ISO time: <YYYY-MM-DD>T<HH-MM-SS>Z in UTC.
export function getRunId(time: string): string {
  return `${ time.slice(0, 10) }T${ getClock(time) }`;
}

// The run directory of the session's run started at the ISO time:
// claude/<YYYY-MM>/<sessionId>/<DD>T<HH-MM-SS>Z in UTC. A listing of a
// session's runs sorts by time.
export function getRunDirectory(projectRoot: string, sessionId: string, time: string): string {
  const month = time.slice(0, 7);
  const stamp = `${ time.slice(8, 10) }T${ getClock(time) }`;

  return join(getAfkDirectory(projectRoot), RUN_HARNESS, month, sessionId, stamp);
}

// The name a person gives a run by: the last two parts of its run directory,
// <sessionId>/<DD>T<HH-MM-SS>Z.
export function getRunName(runDirectory: string): string {
  return `${ basename(dirname(runDirectory)) }/${ basename(runDirectory) }`;
}

// The directory of runs the run directory lies in, as getRunDirectory joins
// it.
export function getRunsDirectory(runDirectory: string): string {
  return resolve(runDirectory, PARENT, PARENT, PARENT, PARENT);
}

function getClock(time: string): string {
  return `${ time.slice(11, 19).replaceAll(':', '-') }Z`;
}
