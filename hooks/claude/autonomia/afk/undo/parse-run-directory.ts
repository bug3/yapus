import { basename, dirname } from 'node:path';

const MONTH = /^\d{4}-\d{2}$/u;
const NAME = /^(\d{2})T(\d{2}-\d{2}-\d{2}Z)_(.+)$/u;

export interface RunDirectoryName {
  // <YYYY-MM-DD>T<HH-MM-SS>Z, the run's start in UTC.
  readonly runId: string;
  // The session that started the run.
  readonly sessionId: string;
}

// The run id and session id a run directory's path names, the inverse of
// getRunDirectory: <YYYY-MM>/<DD>T<HH-MM-SS>Z_<sessionId>; undefined for a
// path of another form.
export function parseRunDirectory(runDirectory: string): RunDirectoryName | undefined {
  const month = basename(dirname(runDirectory));
  const [, day, clock, sessionId] = NAME.exec(basename(runDirectory)) ?? [];

  if (!MONTH.test(month) || day === undefined || clock === undefined || sessionId === undefined) {
    return undefined;
  }

  return { runId: `${ month }-${ day }T${ clock }`, sessionId };
}
