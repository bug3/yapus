import { basename, dirname } from 'node:path';

const MONTH = /^\d{4}-\d{2}$/u;
const NAME = /^(\d{2})T(\d{2}-\d{2}-\d{2}Z)$/u;

export interface RunDirectoryName {
  // <YYYY-MM-DD>T<HH-MM-SS>Z, the run's start in UTC.
  readonly runId: string;
  // The session that started the run.
  readonly sessionId: string;
}

// The run id and session id a run directory's path names, the inverse of
// getRunDirectory: <YYYY-MM>/<sessionId>/<DD>T<HH-MM-SS>Z; undefined for a
// path of another form.
export function parseRunDirectory(runDirectory: string): RunDirectoryName | undefined {
  const sessionDirectory = dirname(runDirectory);
  const month = basename(dirname(sessionDirectory));
  const sessionId = basename(sessionDirectory);
  const [, day, clock] = NAME.exec(basename(runDirectory)) ?? [];

  if (!MONTH.test(month) || day === undefined || clock === undefined) {
    return undefined;
  }

  return { runId: `${ month }-${ day }T${ clock }`, sessionId };
}
