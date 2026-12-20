import type { StoredRow } from '../../../../shared/afk/record/read-run-rows.ts';
import type { Goal } from '../../../../../shared/afk/finish-limits.ts';

// Whether the goals of the handover are verified: with the judge id of the
// last reviewed revision, R0 or R<k>, whose last verdict approved, or with
// each cause that leaves them not verified.
export type GoalCheck =
  | { readonly kind: 'verified'; readonly last: string }
  | { readonly kind: 'unverified'; readonly causes: readonly string[] };

const START = 'R0';
const APPROVE = 'APPROVE';
const REWORK = 'REWORK';

// A verdict row's verdict and hash, as far as the check reads it.
interface Verdict {
  readonly verdict: string;
  readonly hash: string;
}

// The goals of finish.json checked against the rows of record.jsonl. The
// reviewed revisions are revision 0 and each revision k from 1 with a judge
// row of R<k>. They are verified when finish.json names a goal, the start
// check R0 has a verdict, each reviewed revision from 1 has a verdict on its
// judge row's hash, and the last reviewed revision's last verdict approves:
// for revision 0 the last verdict of R0, on revision 0's hash. A later
// approval of the list as it then stands so replaces an earlier REWORK.
export function getGoalCheck(
  goals: readonly Goal[] | undefined,
  rows: readonly StoredRow[],
): GoalCheck {
  if (goals === undefined || goals.length === 0) {
    return { kind: 'unverified', causes: ['finish.json names no goal'] };
  }

  const revisions = rows.filter((row) => row.kind === 'revision');
  const reviewed = revisions.keys().toArray().flatMap((k) => {
    const id = `R${ String(k) }`;
    const judge = rows.findLast((row) => row.kind === 'judge' && row.fields.item === id);
    const hash = judge?.fields.hash;

    return k > 0 && typeof hash === 'string' ? [{ id, hash }] : [];
  });
  const startVerdicts = getVerdicts(rows, START);
  const causes = [
    ...(startVerdicts.length === 0 ? ['no start check R0 has a verdict'] : []),
    ...reviewed
      .filter(({ id, hash }) => !getVerdicts(rows, id).some((verdict) => verdict.hash === hash))
      .map(({ id }) => `revision ${ id } has no verdict`),
  ];
  const last = reviewed.at(-1);

  if (last === undefined) {
    causes.push(...getStartCauses(startVerdicts.at(-1), revisions[0]));
  } else {
    const verdict = getVerdicts(rows, last.id).findLast(({ hash }) => hash === last.hash);

    if (verdict?.verdict === REWORK) {
      causes.push(
        `revision ${ last.id }'s review found a goal the list can pass without (REWORK)`,
      );
    }
  }

  return causes.length === 0
    ? { kind: 'verified', last: last?.id ?? START }
    : { kind: 'unverified', causes };
}

// Why the start check leaves the goals not verified when no revision from 1
// is reviewed: its last verdict asks for rework, or approves a list other
// than revision 0, or revision 0 is not recorded yet; none when it approves
// revision 0, or has no verdict, which its own cause names.
function getStartCauses(verdict: Verdict | undefined, first: StoredRow | undefined): string[] {
  if (verdict === undefined) {
    return [];
  }

  if (verdict.verdict !== APPROVE) {
    return ['the start check R0 found a goal the list can pass without (REWORK)'];
  }

  return first?.fields.hash === verdict.hash
    ? []
    : ['revision 0 is not the list the start check R0 approved'];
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
