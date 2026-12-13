import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isRecord } from '../../../../shared/is-record.ts';
import type {
  AskedFrom,
  Fence,
  FinishResults,
  ItemResult,
  Outcome,
} from '../../../shared/afk/state/finish-limits.ts';
import { RUN_FILES } from '../../../shared/afk/state/get-run-directory.ts';

// The outcomes of an item of finish-results.json in the order the report
// counts them, asked first, since those wait for the person.
export const OUTCOMES = [
  'asked', 'pass', 'held', 'fail', 'timeout', 'guarded', 'unjudged',
] as const satisfies readonly Outcome[];

// The outcomes of an item's own check an ask hides, kept on an asked item.
const ASKED_FROM = [
  'fail', 'timeout', 'guarded', 'unjudged',
] as const satisfies readonly AskedFrom[];

// What the report shows of an item of finish.json.
export interface ListedItem {
  readonly id: string;
  readonly text: string;
}

// What the report shows of finish.json: the items' texts and the fences.
export interface ListedFinish {
  readonly items: readonly ListedItem[];
  readonly fences: readonly Fence[];
}

// A file of the run directory: not there yet, there but not of its form, or
// read.
export type FileRead<T> =
  | { readonly kind: 'absent' }
  | { readonly kind: 'invalid' }
  | { readonly kind: 'read'; readonly value: T };

export interface FinishFiles {
  readonly list: FileRead<ListedFinish>;
  readonly results: FileRead<FinishResults>;
}

const MISSING = 'ENOENT';

// finish.json, as far as the report shows it, and finish-results.json, the
// last finish check, from the run directory.
export function readFinishFiles(runDirectory: string): FinishFiles {
  return {
    list: readJson(join(runDirectory, RUN_FILES.finish), parseList),
    results: readFinishResults(runDirectory),
  };
}

// finish-results.json alone, the last finish check, from the run directory.
export function readFinishResults(runDirectory: string): FileRead<FinishResults> {
  return readJson(join(runDirectory, RUN_FILES.results), parseResults);
}

function readJson<T>(path: string, parse: (value: unknown) => T | undefined): FileRead<T> {
  let text: string;

  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === MISSING) {
      return { kind: 'absent' };
    }

    throw error;
  }

  let value: T | undefined;

  try {
    value = parse(JSON.parse(text));
  } catch {
    value = undefined;
  }

  return value === undefined ? { kind: 'invalid' } : { kind: 'read', value };
}

function parseList(value: unknown): ListedFinish | undefined {
  if (!isRecord(value) || !Array.isArray(value.items) || !Array.isArray(value.fences)) {
    return undefined;
  }

  const items = value.items.map(parseItem);
  const fences = value.fences.map(parseFence);

  return isAll(items) && isAll(fences) ? { items, fences } : undefined;
}

function parseItem(value: unknown): ListedItem | undefined {
  if (!isRecord(value)) {
    return undefined;
  }

  const { id, text } = value;

  return typeof id === 'string' && typeof text === 'string' ? { id, text } : undefined;
}

function parseFence(value: unknown): Fence | undefined {
  if (!isRecord(value)) {
    return undefined;
  }

  const { text, paths } = value;

  return typeof text === 'string' && isStrings(paths) ? { text, paths } : undefined;
}

function parseResults(value: unknown): FinishResults | undefined {
  if (!isRecord(value) || !Array.isArray(value.items)) {
    return undefined;
  }

  const { checkedAt, lastRow, stamp } = value;
  const items = value.items.map(parseResult);
  const isLastRow = lastRow === undefined
    || (typeof lastRow === 'number' && Number.isSafeInteger(lastRow) && lastRow >= 0);

  if (typeof checkedAt !== 'string' || !isLastRow || typeof stamp !== 'string' || !isAll(items)) {
    return undefined;
  }

  return { checkedAt, ...(lastRow === undefined ? {} : { lastRow }), stamp, items };
}

function parseResult(value: unknown): ItemResult | undefined {
  if (!isRecord(value)) {
    return undefined;
  }

  const { id, exitCode, tail } = value;
  const outcome = OUTCOMES.find((known) => known === value.outcome);
  const askedFrom = ASKED_FROM.find((known) => known === value.askedFrom);
  const hasFields = typeof id === 'string' && outcome !== undefined
    && (value.askedFrom === undefined || (outcome === 'asked' && askedFrom !== undefined))
    && (exitCode === undefined || typeof exitCode === 'number')
    && (tail === undefined || typeof tail === 'string');

  if (!hasFields) {
    return undefined;
  }

  return {
    id,
    outcome,
    ...(askedFrom === undefined ? {} : { askedFrom }),
    ...(exitCode === undefined ? {} : { exitCode }),
    ...(tail === undefined ? {} : { tail }),
  };
}

function isAll<T>(values: readonly (T | undefined)[]): values is readonly T[] {
  return values.every((value) => value !== undefined);
}

function isStrings(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((part) => typeof part === 'string');
}
