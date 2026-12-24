import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Fields } from '../files/read-record.ts';
import { parseLines } from '../handoff/session-log.ts';
import { isRecord } from '../is-record.ts';
import { RUN_FILES } from './get-run-directory.ts';

// The file of the run directory that says what the run waits for.
export const WAIT_FILE = 'waiting.json';

// A question of the run and the finish items that wait for its answer.
export interface OpenAsk {
  readonly items: readonly string[];
  readonly question: string;
}

// What a run that waits for the person waits for, as the stop that let the turn end wrote it.
export interface Wait {
  // The ISO time of the first stop of this wait.
  readonly since: string;
  // The highest row number of record.jsonl at that stop.
  readonly lastRow: number;
  readonly passed: number;
  readonly held: number;
  readonly total: number;
  readonly asks: readonly OpenAsk[];
}

// The wait the run is in, from its run directory, or undefined with none. A row written since,
// such as the reply that ends the wait or a step of the main agent, ends it. A file that is not
// of the form shows no wait; one that cannot be read throws.
export function readWait(runDirectory: string): Wait | undefined {
  const path = join(runDirectory, WAIT_FILE);
  const wait = existsSync(path) ? parse(readFileSync(path, 'utf8')) : undefined;

  return isRecord(wait) && isWait(wait) && wait.lastRow === readLastRow(runDirectory)
    ? wait : undefined;
}

// The highest row number of the run's record.jsonl, 0 with no row.
export function readLastRow(runDirectory: string): number {
  const path = join(runDirectory, RUN_FILES.record);
  const rows = existsSync(path) ? parseLines(readFileSync(path, 'utf8')) : [];

  return Math.max(0, ...rows.map(({ n }) => typeof n === 'number' ? n : 0));
}

function parse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function isWait(fields: Fields): fields is Fields & Wait {
  return typeof fields.since === 'string' && Number.isInteger(fields.lastRow)
    && Number.isInteger(fields.passed) && Number.isInteger(fields.held)
    && Number.isInteger(fields.total) && Array.isArray(fields.asks)
    && fields.asks.every((ask: unknown) => isRecord(ask) && typeof ask.question === 'string'
      && Array.isArray(ask.items) && ask.items.every((item: unknown) => typeof item === 'string'));
}
