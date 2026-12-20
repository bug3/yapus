import { parseFinishList } from '../../../../shared/afk/record/read-finish-list.ts';
import type { StoredRow } from '../../../../shared/afk/record/read-run-rows.ts';
import { getChangedItems } from './get-changed-items.ts';
import { getListBase } from './get-list-base.ts';
import { getCountedVerdicts } from './get-review-verdicts.ts';

// A revision of finish.json from the base on (getListBase) with its place
// among the revisions, its review's id, R0 for the base and R<k> for
// revision k after it, and why record revise asks that review, undefined
// when it asks none.
export interface RevisionReview {
  readonly id: string;
  readonly index: number;
  readonly revision: StoredRow;
  readonly why: string | undefined;
}

// A review of a revision of the list: its id, the text of the previous
// revision it is compared with, the revision's own text and why it is asked.
export interface AskedReview {
  readonly id: string;
  readonly from: string;
  readonly to: string;
  readonly why: string;
}

const START = 'R0';

// Each revision of the record from the base on with the review it asks,
// decided as record revise decides it from the rows before the revision
// (getWhy), so that a review asked and never recorded is still known from
// the kept texts. A record with no base starts at revision 0.
export function getRevisionReviews(rows: readonly StoredRow[]): readonly RevisionReview[] {
  const revisions = rows.filter(({ kind }) => kind === 'revision');
  const start = getListBase(revisions)?.index ?? 0;

  return revisions.slice(start).reduce<readonly RevisionReview[]>((reviews, revision, k) => {
    const index = start + k;
    const before = rows.filter(({ n }) => n < revision.n);
    const id = k === 0 ? START : `R${ String(index) }`;
    const why = getWhy(before, reviews, revision.fields.list);

    return [...reviews, { id, index, revision, why }];
  }, []);
}

// The review R<k> a revision of finish.json with the text asks, given the
// rows before it, or none (getWhy); decided with the revision among the
// rows, since it can be the base itself.
export function getRevisionReview(
  rows: readonly StoredRow[],
  text: string,
): AskedReview | undefined {
  const n = Math.max(0, ...rows.map((row) => row.n)) + 1;
  const next = { n, kind: 'revision', fields: { n, kind: 'revision', list: text } };
  const reviews = getRevisionReviews([...rows, next]);
  const last = reviews.at(-1);
  const from = reviews.at(-2)?.revision.fields.list;

  return last?.why !== undefined && typeof from === 'string'
    ? { id: last.id, from, to: text, why: last.why }
    : undefined;
}

// The reviews the revisions asked that no judge row on the revision's hash
// records, as when writing the diff failed after the revision row.
export function getMissingReviews(rows: readonly StoredRow[]): readonly AskedReview[] {
  const reviews = getRevisionReviews(rows);

  return reviews.flatMap(({ id, index, revision, why }, k) => {
    const from = reviews[k - 1]?.revision.fields.list;
    const { hash, list: to } = revision.fields;
    const isRecorded = rows.some((row) => row.kind === 'judge' && row.fields.item === id
      && row.fields.hash === hash);
    const missed = `the review ${ id } that revision ${ String(index) } asked was never recorded`;

    return why === undefined || isRecorded || typeof from !== 'string' || typeof to !== 'string'
      ? []
      : [{ id, from, to, why: missed }];
  });
}

// Whether the revision's review is asked, or a judge row among the rows
// judges it.
export function isReviewed(review: RevisionReview, rows: readonly StoredRow[]): boolean {
  return review.why !== undefined
    || rows.some((row) => row.kind === 'judge' && row.fields.item === review.id);
}

// Why a revision of the list with the text, after the reviews of the
// earlier revisions and the rows before it, asks its review: it removes or
// changes an item, a fence or the branch, or it follows a REWORK
// (isAfterRework). None
// for revision 0, a list that names no goal, a previous revision an older
// version recorded without its text, or a text that is not a finish list.
function getWhy(
  before: readonly StoredRow[],
  reviews: readonly RevisionReview[],
  text: unknown,
): string | undefined {
  const from = reviews.at(-1)?.revision.fields.list;
  const list = typeof text === 'string' ? parseFinishList(text) : undefined;

  if (typeof from !== 'string' || typeof text !== 'string' || typeof list !== 'object'
    || (list.goals ?? []).length === 0) {
    return undefined;
  }

  const changed = getChangedItems(from, text);
  const names = changed === undefined
    ? []
    : [
      ...changed.items,
      ...changed.fences.map((fence) => `the fence "${ fence }"`),
      ...(changed.branch ? ['the branch'] : []),
    ];

  if (names.length > 0) {
    return `it removes or changes ${ names.join(', ') }`;
  }

  return isAfterRework(before, reviews) ? 'it follows a REWORK' : undefined;
}

// Whether the last verdict of the highest reviewed revision (isReviewed) is
// a REWORK of that revision's own list (getCountedVerdicts). A verdict on a
// lower revision that returns later, or one on a list the revision does not
// hold, decides nothing.
function isAfterRework(before: readonly StoredRow[], reviews: readonly RevisionReview[]): boolean {
  const last = reviews.findLast((review) => isReviewed(review, before));

  return last !== undefined
    && getCountedVerdicts(before, last.id, last.revision.fields.hash).at(-1)?.verdict === 'REWORK';
}
