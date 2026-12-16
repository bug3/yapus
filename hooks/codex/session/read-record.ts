import { readFileSync } from 'node:fs';
import { isRecord } from '../../shared/is-record.ts';

export type Fields = Readonly<Record<string, unknown>>;

export function readRecord(file: string | number): Fields {
  const content: unknown = JSON.parse(readFileSync(file, 'utf8'));

  if (!isRecord(content)) {
    throw new Error(`Invalid object in ${ String(file) }`);
  }

  return content;
}

export function field(record: Fields, key: string): string {
  const text = record[key];

  if (typeof text !== 'string' || text === '') {
    throw new Error(`Missing ${ key }`);
  }

  return text;
}
