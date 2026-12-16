import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isRecord } from '../../../../shared/is-record.ts';
import { RUN_FILES } from '../../../../shared/afk/get-run-directory.ts';

// A row of record.jsonl as the file holds it: its number, its kind and every
// field, the two of them included, for the caller to read by name.
export interface StoredRow {
  readonly n: number;
  readonly kind: string;
  readonly fields: Readonly<Record<string, unknown>>;
}

const MISSING = 'ENOENT';

// The rows of the run's record.jsonl in file order; none when the file does
// not exist. A line that is not a JSON object with a whole number n from 1
// and a string kind is left out, so one torn line hides no other row.
export function readRunRows(runDirectory: string): readonly StoredRow[] {
  let text: string;

  try {
    text = readFileSync(join(runDirectory, RUN_FILES.record), 'utf8');
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === MISSING) {
      return [];
    }

    throw error;
  }

  return text.split('\n').map(parseRow).filter((row) => row !== undefined);
}

function parseRow(line: string): StoredRow | undefined {
  let fields: unknown;

  try {
    fields = JSON.parse(line);
  } catch {
    return undefined;
  }

  return isRecord(fields) ? getStoredRow(fields) : undefined;
}

// A JSON object's fields as a stored row: a whole number n from 1 and a string
// kind, else undefined.
export function getStoredRow(fields: Readonly<Record<string, unknown>>): StoredRow | undefined {
  const { n, kind } = fields;

  return typeof n === 'number' && Number.isSafeInteger(n) && n >= 1 && typeof kind === 'string'
    ? { n, kind, fields }
    : undefined;
}
