import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { basename, join } from 'node:path';
import { hashText } from '../files/hash-text.ts';
import type { Fields } from '../files/read-record.ts';
import type { Session } from '../history/work-record.ts';
import { isRecord } from '../is-record.ts';
import { isSafeId } from '../is-safe-id.ts';
import { getHarnessDirectory } from '../sessions/get-session-path.ts';
import { isMonthName } from '../sessions/is-month-name.ts';
import type { Harness } from '../store/layout/machine-store.ts';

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

export function entryDigest(entry: Entry): string {
  return hashText(JSON.stringify([entry.time, entry.line, entry.prompt]));
}

// A log's harness is its directory: a Codex log is named by the thread id.
export function sessionLog(root: string, harness: Harness, path: string): SessionLog | undefined {
  const id = /^\d{2}T\d{2}-\d{2}-\d{2}Z_([A-Za-z0-9-]+)\.jsonl$/.exec(basename(path))?.[1];

  if (!isSafeId(id) || !lstatSync(path).isFile() || realpathSync(path) !== path) {
    return undefined;
  }

  const records = parseLines(readFileSync(path, 'utf8'));
  const first = records.find((record) => typeof record.prompt === 'string');

  if (first === undefined) {
    return undefined;
  }

  if (harness === 'codex') {
    if (first.client !== 'codex' || id !== first.session) {
      return undefined;
    }

    const own = records.filter((row) => typeof row.prompt !== 'string'
      || (row.client === 'codex' && row.session === id));

    return { root, client: 'codex', session: id, records: own };
  }

  if (first.client !== undefined && first.client !== 'claude') {
    return undefined;
  }

  const own = records.filter((row) => (row.client === undefined || row.client === 'claude')
    && (row.session === undefined || row.session === id));

  return { root, client: 'claude', session: id, records: own };
}

const HARNESSES: readonly Harness[] = ['claude', 'codex'];

export function logs(root: string): SessionLog[] {
  return HARNESSES.flatMap((harness) => {
    const sessions = getHarnessDirectory(root, harness);

    if (!existsSync(sessions) || !lstatSync(sessions).isDirectory()
      || realpathSync(sessions) !== sessions) {
      return [];
    }

    return readdirSync(sessions, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && isMonthName(entry.name))
      .flatMap(({ name }) => {
        const month = join(sessions, name);

        return readdirSync(month, { withFileTypes: true }).filter((file) => file.isFile())
          .map((file) => sessionLog(root, harness, join(month, file.name)))
          .filter((log) => log !== undefined);
      });
  });
}
