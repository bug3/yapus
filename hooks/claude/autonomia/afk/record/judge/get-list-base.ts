import type { FinishList } from '../../../../../shared/afk/finish-limits.ts';
import { parseFinishList } from '../../../../shared/afk/record/read-finish-list.ts';
import type { StoredRow } from '../../../../shared/afk/record/read-run-rows.ts';

// The revision the goals stay as and the start check R0 judges: its place
// among the revisions, its row and its kept list, undefined when that list
// does not read.
export interface ListBase {
  readonly index: number;
  readonly row: StoredRow;
  readonly list: FinishList | undefined;
}

// The base of the revisions: revision 0 when it keeps a list; in a record
// whose revision 0 an older version wrote without one, the first revision
// that keeps a list naming goals, so that goals added after an upgrade are
// frozen and reviewed as those of revision 0; undefined when there is none.
export function getListBase(revisions: readonly StoredRow[]): ListBase | undefined {
  const kept = revisions.map((row, index) => ({ index, row, list: readList(row) }));
  const [first] = kept;

  return typeof first?.row.fields.list === 'string'
    ? first
    : kept.find(({ list }) => (list?.goals ?? []).length > 0);
}

function readList(row: StoredRow): FinishList | undefined {
  const text = row.fields.list;
  const list = typeof text === 'string' ? parseFinishList(text) : undefined;

  return typeof list === 'string' ? undefined : list;
}
