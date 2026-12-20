import { parseFinishList } from '../../../../shared/afk/record/read-finish-list.ts';
import type { StoredRow } from '../../../../shared/afk/record/read-run-rows.ts';
import { hashText } from '../../../../../shared/files/hash-text.ts';
import type { FinishList, Goal } from '../../../../../shared/afk/finish-limits.ts';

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

// A verdict row's verdict and hash, as far as the check reads it.
interface Verdict {
  readonly verdict: string;
  readonly hash: string;
}

// The goals the head shows: those of the list revision 0 keeps, since they
// stay as the handover gave them, or those of finish.json as it stands when
// revision 0 keeps no list that reads, as in a record of an older version or
// before revision 0.
export function getHeadGoals(file: GoalFile, rows: readonly StoredRow[]): readonly Goal[] {
  const kept = readKeptList(rows);

  return (kept === undefined ? file.goals : kept.goals) ?? [];
}

// The goals the head shows (getHeadGoals) checked against the rows of
// record.jsonl. The reviewed revisions are revision 0 and each revision k
// from 1 with a judge row of R<k>. They are verified when the goals hold one,
// the start check R0 has a verdict, each reviewed revision from 1 has a
// verdict on its own hash, which a judge row of its review holds too, and the
// last reviewed revision's last such verdict approves: for revision 0 the
// last verdict of R0, on revision 0's hash. A later approval of the list as
// it then stands so replaces an earlier REWORK. When revision 0 keeps a list,
// finish.json must also be the text the last revision row hashes, since an
// edit no revision recorded, or one record revise refused, is a list no
// review read. With no goal to show, the causes are that finish.json names
// none, left out when an edit that differs from its last revision gave it
// one, and that it differs.
export function getGoalCheck(file: GoalFile, rows: readonly StoredRow[]): GoalCheck {
  const revisions = rows.filter((row) => row.kind === 'revision');
  const isDiffering = readKeptList(rows) !== undefined
    && !isLastRevision(file.text, revisions.at(-1));
  const fileCauses = isDiffering ? ['finish.json differs from its last revision'] : [];

  if (getHeadGoals(file, rows).length === 0) {
    const isEditedToGoals = isDiffering && (file.goals ?? []).length > 0;

    return {
      kind: 'unverified',
      causes: [...(isEditedToGoals ? [] : ['finish.json names no goal']), ...fileCauses],
    };
  }

  const reviewed = revisions.entries().toArray().flatMap(([k, revision]) => {
    const id = `R${ String(k) }`;
    const { hash } = revision.fields;
    const isJudged = rows.some((row) => row.kind === 'judge' && row.fields.item === id);

    return k > 0 && isJudged ? [{ id, verdicts: getCountedVerdicts(rows, id, hash) }] : [];
  });
  const startVerdict = getVerdicts(rows, START).at(-1);
  const causes = [
    ...(startVerdict === undefined ? ['no start check R0 has a verdict'] : []),
    ...getAnswerCauses(startVerdict, 'the start check R0'),
    ...reviewed.flatMap(({ id, verdicts }) => verdicts.length === 0
      ? [`revision ${ id } has no verdict`]
      : getAnswerCauses(verdicts.at(-1), `revision ${ id }'s review`)),
  ];
  const last = reviewed.at(-1);

  if (last === undefined) {
    causes.push(...getStartCauses(startVerdict, revisions[0]));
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

// Why the start check leaves the goals not verified when no revision from 1
// is reviewed: its last verdict asks for rework, or approves a list other
// than revision 0, or revision 0 is not recorded yet; none when it approves
// revision 0, or has no verdict or an answer that is none, which their own
// causes name.
function getStartCauses(verdict: Verdict | undefined, first: StoredRow | undefined): string[] {
  if (verdict === undefined || !VERDICTS.has(verdict.verdict)) {
    return [];
  }

  if (verdict.verdict === REWORK) {
    return ['the start check R0 found a goal the list can pass without (REWORK)'];
  }

  return first?.fields.hash === verdict.hash
    ? []
    : ['revision 0 is not the list the start check R0 approved'];
}

// The list revision 0, the record's first revision row, keeps, or undefined
// when it keeps none, as an older version wrote it, or one that does not
// read.
function readKeptList(rows: readonly StoredRow[]): FinishList | undefined {
  const text = rows.find((row) => row.kind === 'revision')?.fields.list;
  const kept = typeof text === 'string' ? parseFinishList(text) : undefined;

  return typeof kept === 'string' ? undefined : kept;
}

// Whether finish.json's text is the one the revision row hashes; a file that
// cannot be read is not.
function isLastRevision(text: string | undefined, last: StoredRow | undefined): boolean {
  return text !== undefined && last?.fields.hash === hashText(text);
}

// The verdicts of the review that count for the revision whose hash is
// given: those on that hash, when a judge row of the review holds it too, so
// that a verdict on another list, or a judge row of another revision that
// took the review's id, counts for nothing.
function getCountedVerdicts(rows: readonly StoredRow[], item: string, hash: unknown): Verdict[] {
  const isJudged = rows.some((row) => row.kind === 'judge' && row.fields.item === item
    && row.fields.hash === hash);

  return isJudged ? getVerdicts(rows, item).filter((verdict) => verdict.hash === hash) : [];
}

// The verdict rows of the item, in the record's order, each with a verdict
// and a hash.
function getVerdicts(rows: readonly StoredRow[], item: string): Verdict[] {
  return rows.flatMap(({ kind, fields }) => {
    const { verdict, hash } = fields;

    return kind === 'verdict' && fields.item === item
      && typeof verdict === 'string' && typeof hash === 'string'
      ? [{ verdict, hash }]
      : [];
  });
}
