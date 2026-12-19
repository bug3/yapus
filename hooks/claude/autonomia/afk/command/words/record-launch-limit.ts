import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { isRecord } from '../../../../../shared/is-record.ts';
import { LIMIT, readLimit } from '../../../../../shared/settings/read-limit.ts';
import { getSettingPath } from '../../../../../shared/settings/resolve-setting.ts';
import { getLimitRecordPath } from '../../../../shared/afk/state/get-run-state-path.ts';

const MISSING = 'ENOENT';

// A launch limit file: its text, or absent when there was no file.
interface FileText {
  readonly text?: string;
}

// The session's launch limit file before the run, and as the run's start left
// it; a record written before the start kept the second has no left.
interface LimitRecord extends FileText {
  readonly left?: FileText;
}

// Records the session's launch limit file as it is, before a run's start
// sets the run's limit in it, and as the start leaves it: the text it writes,
// or with none the file as it is.
export function recordLaunchLimit(
  dataDir: string,
  sessionId: string,
  written: string | undefined,
): void {
  const text = readText(getSettingPath(dataDir, LIMIT, sessionId));
  const record: LimitRecord = { ...toFileText(text), left: toFileText(written ?? text) };
  const path = getLimitRecordPath(dataDir, sessionId);

  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${ JSON.stringify(record) }\n`);
}

// Puts the session's launch limit file back as the record holds it, writing
// its text or removing it when the session had none, and removes the record.
// After a run that made launches, the session's file then holds the limit in
// force before the run plus those launches, unless that limit is invalid.
// With no record, or one that cannot be read, the file stays as it is; a file
// that no longer holds what the start left in it, a limit the person set
// during the run, stays as it is too and the record is removed.
export function restoreLaunchLimit(dataDir: string, sessionId: string, launches: number): void {
  const path = getLimitRecordPath(dataDir, sessionId);
  const record = parseRecord(readText(path));

  if (record === undefined) {
    return;
  }

  const limitPath = getSettingPath(dataDir, LIMIT, sessionId);

  if (record.left !== undefined && readText(limitPath) !== record.left.text) {
    rmSync(path, { force: true });

    return;
  }

  // The session's limit lies in orchestra's folder, which the run state's
  // folder does not make.
  mkdirSync(dirname(limitPath), { recursive: true });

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

  const { text: limitText, left } = value;

  if (!isOptionalText(limitText)) {
    return undefined;
  }

  if (left === undefined) {
    return toFileText(limitText);
  }

  if (!isRecord(left) || !isOptionalText(left.text)) {
    return undefined;
  }

  return { ...toFileText(limitText), left: toFileText(left.text) };
}

function toFileText(text: string | undefined): FileText {
  return text === undefined ? {} : { text };
}

function isOptionalText(value: unknown): value is string | undefined {
  return value === undefined || typeof value === 'string';
}
