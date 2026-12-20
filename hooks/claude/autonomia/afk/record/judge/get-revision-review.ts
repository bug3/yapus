import type { FinishList } from '../../../../../shared/afk/finish-limits.ts';
import type { StoredRow } from '../../../../shared/afk/record/read-run-rows.ts';
import { getChangedItems } from './get-changed-items.ts';
import { judgeIds } from './judge-ids.ts';

// The review R<k> a revision of the list as read asks, given the rows before
// it: its id, the text of the previous revision and why it is asked; none
// for revision 0, a list that names no goal, a previous revision an older
// version recorded without its text, or a revision that removes and changes
// nothing while the last verdict on a review of the list is not REWORK.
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
  const verdict = rows.findLast(({ kind, fields }) => kind === 'verdict'
    && typeof fields.item === 'string' && judgeIds.list.test(fields.item));
  const id = `R${ String(revisions.length) }`;

  if (names.length > 0) {
    return { id, from, why: `it removes or changes ${ names.join(', ') }` };
  }

  return verdict?.fields.verdict === 'REWORK'
    ? { id, from, why: 'it follows a REWORK' }
    : undefined;
}
