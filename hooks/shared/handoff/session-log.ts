import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { basename, join } from 'node:path';
import type { Fields } from '../files/read-record.ts';
import type { Session } from '../history/work-record.ts';
import { isRecord } from '../is-record.ts';
import { isSafeId } from '../is-safe-id.ts';
import { getSessionsDirectory } from '../sessions/get-session-path.ts';
import { isMonthName } from '../sessions/is-month-name.ts';

export interface Entry extends Fields {
  readonly line: number;
  readonly time: string;
}

export interface SessionLog extends Session {
  readonly root: string;
  readonly records: readonly Entry[];
}

export function parseLines(text: string): Entry[] {
  return text.split('\n').flatMap((line, index) => {
    let row: unknown;

    try {
      row = JSON.parse(line);
    } catch {
      return [];
    }

    if (!isRecord(row) || typeof row.time !== 'string' || !Number.isFinite(Date.parse(row.time))) {
      return [];
    }

    return [{ ...row, time: row.time, line: index + 1 }];
  });
}

export function sessionLog(root: string, path: string): SessionLog | undefined {
  const id = /_([A-Za-z0-9-]+)\.jsonl$/.exec(basename(path))?.[1];

  if (!isSafeId(id) || !lstatSync(path).isFile() || realpathSync(path) !== path) {
    return undefined;
  }

  const records = parseLines(readFileSync(path, 'utf8'));
  const first = records.find((record) => typeof record.prompt === 'string');

  if (first === undefined) {
    return undefined;
  }

  if (first.client === 'codex') {
    if (!isSafeId(first.session) || id !== `codex-${ first.session }`) {
      return undefined;
    }

    return { root, client: 'codex', session: first.session, records };
  }

  return { root, client: 'claude', session: id, records };
}

export function logs(root: string): SessionLog[] {
  const sessions = getSessionsDirectory(root);

  if (!existsSync(sessions) || !lstatSync(sessions).isDirectory()
    || realpathSync(sessions) !== sessions) {
    return [];
  }

  return readdirSync(sessions, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && isMonthName(entry.name))
    .flatMap(({ name }) => {
      const month = join(sessions, name);

      return readdirSync(month, { withFileTypes: true }).filter((file) => file.isFile())
        .map((file) => sessionLog(root, join(month, file.name)))
        .filter((log) => log !== undefined);
    });
}
