import { askSources, type AskRow } from '../state/run-row-kinds.ts';
import type { StoredRow } from '../../../shared/afk/record/read-run-rows.ts';

// The ask rows of a run's record numbered after its last reply row and its
// last revision row, in the record's order: the asks the run still waits on.
// A revision ends an ask because an ask names items by id alone, and the id
// of a revised finish.json may name another check. A record with no ask row,
// such as one written before the ask word, has none. An ask row not of its
// form is left out, so a damaged row ends no wait and starts none.
export function getLiveAsks(rows: readonly StoredRow[]): readonly AskRow[] {
  const lastEnd = Math.max(0, ...rows
    .filter(({ kind }) => kind === 'reply' || kind === 'revision')
    .map(({ n }) => n));

  return rows
    .filter(({ n, kind }) => kind === 'ask' && n > lastEnd)
    .map(readAskRow)
    .filter((row) => row !== undefined);
}

function readAskRow({ n, fields }: StoredRow): AskRow | undefined {
  const { time, items, question, reason } = fields;
  const source = askSources.find((known) => known === fields.source);
  const hasFields = typeof time === 'string' && isItemList(items)
    && typeof question === 'string' && typeof reason === 'string'
    && (fields.source === undefined || source !== undefined);

  if (!hasFields) {
    return undefined;
  }

  const row: AskRow = { n, time, kind: 'ask', items, question, reason };

  return source === undefined ? row : { ...row, source };
}

function isItemList(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.length > 0
    && value.every((item) => typeof item === 'string');
}
