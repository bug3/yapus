import type { StoredRow } from '../../../../shared/afk/record/read-run-rows.ts';

// A verdict row's verdict and hash.
export interface Verdict {
  readonly verdict: string;
  readonly hash: string;
}

// The verdicts of the review that count for the revision whose hash is
// given: those on that hash, when a judge row of the review holds it too, so
// that a verdict on another list, or a judge row of another revision that
// took the review's id, counts for nothing.
export function getCountedVerdicts(
  rows: readonly StoredRow[],
  item: string,
  hash: unknown,
): Verdict[] {
  const isJudged = rows.some((row) => row.kind === 'judge' && row.fields.item === item
    && row.fields.hash === hash);

  return isJudged ? getReviewVerdicts(rows, item).filter((verdict) => verdict.hash === hash) : [];
}

// The verdict rows of the item, in the record's order, each with a verdict
// and a hash.
export function getReviewVerdicts(rows: readonly StoredRow[], item: string): Verdict[] {
  return rows.flatMap(({ kind, fields }) => {
    const { verdict, hash } = fields;

    return kind === 'verdict' && fields.item === item
      && typeof verdict === 'string' && typeof hash === 'string'
      ? [{ verdict, hash }]
      : [];
  });
}
