import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { isRecord } from '../../../../../shared/is-record.ts';
import { LIMIT, readLimit } from '../../../settings/read-limit.ts';
import { getSettingPath } from '../../../settings/resolve-setting.ts';
import { getLimitRecordPath } from '../../state/get-run-state-path.ts';

const MISSING = 'ENOENT';

// The session's launch limit file before the run: its text, or absent when
// the session had none.
interface LimitRecord {
  readonly text?: string;
}

// Records the session's launch limit file as it is, before a run's start
// sets the run's limit in it: its text, or that there is none.
export function recordLaunchLimit(dataDir: string, sessionId: string): void {
  const text = readText(getSettingPath(dataDir, LIMIT.name, sessionId));
  const record: LimitRecord = text === undefined ? {} : { text };
  const path = getLimitRecordPath(dataDir, sessionId);

  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${ JSON.stringify(record) }\n`);
}

// Puts the session's launch limit file back as the record holds it, writing
// its text or removing it when the session had none, and removes the record.
// After a run that made launches, the session's file then holds the limit in
// force before the run plus those launches, unless that limit is invalid.
// With no record, or one that cannot be read, the file stays as it is.
export function restoreLaunchLimit(dataDir: string, sessionId: string, launches: number): void {
  const path = getLimitRecordPath(dataDir, sessionId);
  const record = parseRecord(readText(path));

  if (record === undefined) {
    return;
  }

  const limitPath = getSettingPath(dataDir, LIMIT.name, sessionId);

  if (record.text === undefined) {
    rmSync(limitPath, { force: true });
  } else {
    writeFileSync(limitPath, record.text);
  }

  rmSync(path, { force: true });

  if (launches <= 0) {
    return;
  }

  const limit = readLimit(dataDir, sessionId);

  if (limit.kind === 'value') {
    writeFileSync(limitPath, `${ String(limit.value + launches) }\n`);
  }
}

function readText(path: string): string | undefined {
  try {
    return readFileSync(path, 'utf8');
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === MISSING) {
      return undefined;
    }

    throw error;
  }
}

function parseRecord(text: string | undefined): LimitRecord | undefined {
  if (text === undefined) {
    return undefined;
  }

  let value: unknown;

  try {
    value = JSON.parse(text);
  } catch {
    return undefined;
  }

  if (!isRecord(value)) {
    return undefined;
  }

  const { text: limitText } = value;

  if (limitText === undefined) {
    return {};
  }

  return typeof limitText === 'string' ? { text: limitText } : undefined;
}
