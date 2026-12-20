import type { StoredRow } from '../../../../shared/afk/record/read-run-rows.ts';
import { hashText } from '../../../../../shared/files/hash-text.ts';
import type { Goal } from '../../../../../shared/afk/finish-limits.ts';
import { getListBase } from '../../record/judge/get-list-base.ts';
import {
  getCountedVerdicts,
  getReviewVerdicts,
  type Verdict,
} from '../../record/judge/get-review-verdicts.ts';
import { getRevisionReviews, isReviewed } from '../../record/judge/get-revision-review.ts';

// Whether the goals of the handover are verified: with the judge id of the
// last reviewed revision, R0 or R<k>, whose last verdict approved, or with
// each cause that leaves them not verified.
export type GoalCheck =
  | { readonly kind: 'verified'; readonly last: string }
  | { readonly kind: 'unverified'; readonly causes: readonly string[] };

// finish.json as the report reads it: the goals it names and its text, both
// undefined when it cannot be read.
export interface GoalFile {
  readonly goals: readonly Goal[] | undefined;
  readonly text: string | undefined;
}

const START = 'R0';
const APPROVE = 'APPROVE';
const REWORK = 'REWORK';
const VERDICTS: ReadonlySet<string> = new Set([APPROVE, REWORK]);

// The goals the head shows: those of the list the base keeps (getListBase),
// revision 0 or, after a revision 0 of an older version, the first revision
// that keeps a list naming goals, since they stay as the handover gave them;
// or those of finish.json as it stands when no base keeps a list that reads,
// as in a record of an older version or before revision 0.
export function getHeadGoals(file: GoalFile, rows: readonly StoredRow[]): readonly Goal[] {
  const kept = getListBase(rows.filter((row) => row.kind === 'revision'))?.list;

  return (kept === undefined ? file.goals : kept.goals) ?? [];
}

// The goals the head shows (getHeadGoals) checked against the rows of
// record.jsonl. The reviewed revisions are the base, whose review is the
// start check R0, and each revision k after it whose review R<k> record
// revise asks, as decided again from the texts the revisions keep
// (getRevisionReviews), or a judge row of R<k> judges, so that a review
// asked and never recorded leaves the goals unverified. They are verified
// when the goals hold one, the start check R0 has a verdict, each reviewed
// revision after the base has a verdict on its own hash, which a judge row
// of its review holds too, and the last reviewed revision's last such
// verdict approves: for the base the last verdict of R0, on the base's
// hash. A later approval of the list as it then stands so replaces an
// earlier REWORK. Only APPROVE and REWORK are verdicts. When a revision
// keeps a list, finish.json must also be the text the last revision row
// hashes, since an edit no revision recorded, or one record revise refused,
// is a list no review read. With no goal to show, the causes are that
// finish.json names none, left out when an edit that differs from its last
// revision gave it one, and that it differs.
export function getGoalCheck(file: GoalFile, rows: readonly StoredRow[]): GoalCheck {
  const revisions = rows.filter((row) => row.kind === 'revision');
  const isDiffering = revisions.some((row) => typeof row.fields.list === 'string')
    && !isLastRevision(file.text, revisions.at(-1));
  const fileCauses = isDiffering ? ['finish.json differs from its last revision'] : [];

  if (getHeadGoals(file, rows).length === 0) {
    const isEditedToGoals = isDiffering && (file.goals ?? []).length > 0;

    return {
      kind: 'unverified',
      causes: [...(isEditedToGoals ? [] : ['finish.json names no goal']), ...fileCauses],
    };
  }

  const reviews = getRevisionReviews(rows);
  const reviewed = reviews
    .slice(1)
    .filter((review) => isReviewed(review, rows))
    .map(({ id, revision }) => {
      const verdicts = getCountedVerdicts(rows, id, revision.fields.hash);

      return { id, verdicts };
    });
  const startVerdict = getReviewVerdicts(rows, START).at(-1);
  const causes = [
    ...(startVerdict === undefined ? ['no start check R0 has a verdict'] : []),
    ...getAnswerCauses(startVerdict, 'the start check R0'),
    ...reviewed.flatMap(({ id, verdicts }) => verdicts.length === 0
      ? [`revision ${ id } has no verdict`]
      : getAnswerCauses(verdicts.at(-1), `revision ${ id }'s review`)),
  ];
  const last = reviewed.at(-1);

  if (last === undefined) {
    causes.push(...getStartCauses(startVerdict, reviews[0]?.revision));
  } else if (last.verdicts.at(-1)?.verdict === REWORK) {
    causes.push(`revision ${ last.id }'s review found a goal the list can pass without (REWORK)`);
  }

  causes.push(...fileCauses);

  return causes.length === 0
    ? { kind: 'verified', last: last?.id ?? START }
    : { kind: 'unverified', causes };
}

// The cause a review's last answer gives when it is neither APPROVE nor
// REWORK, the only verdicts, so that no other word reads as an approval.
function getAnswerCauses(answer: Verdict | undefined, review: string): string[] {
  const word = answer?.verdict;

  return word === undefined || VERDICTS.has(word)
    ? []
    : [`${ review } returned "${ word }", which is neither ${ APPROVE } nor ${ REWORK }`];
}

// Why the start check leaves the goals not verified when no revision after
// the base is reviewed: its last verdict asks for rework, or approves a list
// other than the base, or no revision is recorded yet; none when it approves
// the base, or has no verdict or an answer that is none, which their own
// causes name.
function getStartCauses(verdict: Verdict | undefined, base: StoredRow | undefined): string[] {
  if (verdict === undefined || !VERDICTS.has(verdict.verdict)) {
    return [];
  }

  if (verdict.verdict === REWORK) {
    return ['the start check R0 found a goal the list can pass without (REWORK)'];
  }

  return base?.fields.hash === verdict.hash
    ? []
    : ['revision 0 is not the list the start check R0 approved'];
}

// Whether finish.json's text is the one the revision row hashes; a file that
// cannot be read is not.
function isLastRevision(text: string | undefined, last: StoredRow | undefined): boolean {
  return text !== undefined && last?.fields.hash === hashText(text);
}
