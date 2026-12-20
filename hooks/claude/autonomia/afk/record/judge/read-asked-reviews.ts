import { isRecord } from '../../../../../shared/is-record.ts';
import type { StoredRow } from '../../../../shared/afk/record/read-run-rows.ts';
import { judgeIds } from './judge-ids.ts';

const CHECK = 'check';
const JUDGE = 'judge';

// The judge rows of the direction reviews the run asked for: each that a
// later check row's review names, so the judge row of a review whose check
// row could not be written, which the facts never gave, starts no hour and
// takes no id.
export function readAskedReviews(rows: readonly StoredRow[]): StoredRow[] {
  return rows.filter(({ kind, fields }, index) => kind === JUDGE
    && typeof fields.item === 'string' && judgeIds.direction.test(fields.item)
    && rows.slice(index + 1).some((row) => row.kind === CHECK && isRecord(row.fields.review)
      && row.fields.review.id === fields.item));
}
