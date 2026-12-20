import type { FinishList } from '../../../../../shared/afk/finish-limits.ts';
import type { StoredRow } from '../../../../shared/afk/record/read-run-rows.ts';
import { getChangedItems } from './get-changed-items.ts';
import { getCountedVerdicts } from './get-review-verdicts.ts';

// The review R<k> a revision of the list as read asks, given the rows before
// it: its id, the text of the previous revision and why it is asked; none
// for revision 0, a list that names no goal, a previous revision an older
// version recorded without its text, or a revision that removes and changes
// nothing and follows no REWORK (isAfterRework).
export function getRevisionReview(
  rows: readonly StoredRow[],
  finish: { readonly list: FinishList; readonly text: string },
): { readonly id: string; readonly from: string; readonly why: string } | undefined {
  const revisions = rows.filter(({ kind }) => kind === 'revision');
  const from = revisions.at(-1)?.fields.list;

  if (typeof from !== 'string' || (finish.list.goals ?? []).length === 0) {
    return undefined;
  }

  const changed = getChangedItems(from, finish.text);
  const names = changed === undefined
    ? []
    : [...changed.items, ...changed.fences.map((text) => `the fence "${ text }"`)];
  const id = `R${ String(revisions.length) }`;

  if (names.length > 0) {
    return { id, from, why: `it removes or changes ${ names.join(', ') }` };
  }

  return isAfterRework(rows, revisions)
    ? { id, from, why: 'it follows a REWORK' }
    : undefined;
}

// Whether the last verdict of the highest reviewed revision, one with a
// judge row of its review, R0 for revision 0, is a REWORK of that revision's
// own list (getCountedVerdicts). A verdict on a lower revision that returns
// later, or one on a list the revision does not hold, decides nothing.
function isAfterRework(rows: readonly StoredRow[], revisions: readonly StoredRow[]): boolean {
  const reviewed = revisions.entries().toArray().findLast(([k]) => rows.some((row) =>
    row.kind === 'judge' && row.fields.item === `R${ String(k) }`));

  if (reviewed === undefined) {
    return false;
  }

  const [k, revision] = reviewed;

  return getCountedVerdicts(rows, `R${ String(k) }`, revision.fields.hash).at(-1)?.verdict
    === 'REWORK';
}
