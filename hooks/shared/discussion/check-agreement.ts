import type { DecisionRecordRow } from '../decisions/decision-row-kinds.ts';
import type { PointKind } from './read-point-kinds.ts';
import { type AgreementProblem, OK, type ParsedAgreement, type Point } from './parse-agreement.ts';

// The person's decision record as the check reads it: its rows, or why it
// could not be reached, such as no record directory or one that cannot be
// read.
export type OkRecord =
  | { readonly kind: 'rows'; readonly rows: readonly DecisionRecordRow[] }
  | { readonly kind: 'unreached'; readonly cause: string };

// The ok of an agreed agreement: the agreement row checked, or why it was not.
type AgreedOk =
  | { readonly kind: 'checked'; readonly row: string }
  | { readonly kind: 'not-checked'; readonly cause: string };

export type AgreementCheck =
  | { readonly kind: 'agreed'; readonly points: number; readonly ok: AgreedOk }
  | { readonly kind: 'problems'; readonly problems: readonly AgreementProblem[] };

type OkJudgement =
  | { readonly kind: 'ok'; readonly ok: AgreedOk }
  | { readonly kind: 'problems'; readonly problems: readonly AgreementProblem[] };

const EVIDENCE_FORM = '; evidence: <the command, or what the person will see>';

// Judges a parsed agreement: its form problems, a point of a kind not in
// kinds, a kind no point covers, an agreed point of an evidence kind that
// names none, and the ok. With the record's rows, an ok that is missing, or
// cites a row that is missing, not an agreement row, of another choice than
// the text's okChoice, named by a correction, or followed in its session by a
// correction typed after its quoted line or box answer that names no row, is a
// problem; with the record unreached, the ok is not checked and the agreement
// is agreed without it.
// Reads nothing and writes nothing.
export function checkAgreement(
  parsed: ParsedAgreement,
  kinds: readonly PointKind[],
  record: OkRecord,
): AgreementCheck {
  const ok = judgeOk(parsed, record);
  const problems = [
    ...parsed.problems,
    ...getKindProblems(parsed.points, kinds),
    ...(ok.kind === 'problems' ? ok.problems : []),
  ];

  if (problems.length > 0 || ok.kind === 'problems') {
    return { kind: 'problems', problems };
  }

  return { kind: 'agreed', points: parsed.points.length, ok: ok.ok };
}

function getKindProblems(
  points: readonly Point[],
  kinds: readonly PointKind[],
): readonly AgreementProblem[] {
  return [
    ...points.flatMap((point) => getPointProblems(point, kinds)),
    ...kinds.filter((kind) => !points.some((point) => point.kind === kind.id))
      .map((kind) => ({
        detail: `no point of the kind ${ kind.id }: agree it, defer it or mark it not arising`,
      })),
  ];
}

function getPointProblems(point: Point, kinds: readonly PointKind[]): readonly AgreementProblem[] {
  const kind = kinds.find(({ id }) => id === point.kind);

  if (kind === undefined) {
    const known = kinds.map(({ id }) => id).join(', ');

    return [{
      line: point.line,
      detail: `point ${ point.id } names the unknown kind ${ point.kind }: name one of ${ known }`,
    }];
  }

  return kind.evidence && point.state === 'agreed' && !point.evidence
    ? [{
      line: point.line,
      detail: `agreed point ${ point.id } of the kind ${ kind.id } names no evidence: `
        + `put ${ EVIDENCE_FORM } before its source`,
    }]
    : [];
}

function judgeOk(parsed: ParsedAgreement, record: OkRecord): OkJudgement {
  switch (record.kind) {
    case 'rows':
      return judgeOkRow(parsed, record.rows);
    case 'unreached':
      return { kind: 'ok', ok: { kind: 'not-checked', cause: record.cause } };
  }
}

function judgeOkRow(parsed: ParsedAgreement, rows: readonly DecisionRecordRow[]): OkJudgement {
  const { ok, okChoice } = parsed;

  if (ok === undefined) {
    return problemsOf({
      detail: `no ok: record the person's ok with the choice ${ okChoice } `
        + `and write its row under ${ OK }`,
    });
  }

  const row = rows.find(({ id }) => id === ok.row);

  if (row === undefined) {
    return problemsOf({ line: ok.line, detail: `row ${ ok.row } is not in the decision record` });
  }

  if (row.kind !== 'agreement') {
    return problemsOf({
      line: ok.line,
      detail: `row ${ ok.row } is a ${ row.kind } row: the person's ok must be an agreement row`,
    });
  }

  const problems = [
    ...(row.choice === okChoice
      ? []
      : [{
        line: ok.line,
        detail: `row ${ ok.row } records the choice ${ row.choice }, not ${ okChoice }: `
          + 'the text changed after the ok; ask for the ok again',
      }]),
    ...rows.filter((other) => other.kind === 'correction' && other.corrects === ok.row)
      .map(({ id }) => ({
        line: ok.line,
        detail: `row ${ ok.row } is corrected by row ${ id }: ask for the ok again`,
      })),
    ...rows.filter((other) => other.kind === 'correction' && other.corrects === undefined
      && (other.origin === 'codex') === (row.origin === 'codex')
      && other.session === row.session && Date.parse(other.quoteTime) > Date.parse(row.quoteTime))
      .map(({ id }) => ({
        line: ok.line,
        detail: `row ${ ok.row } may be corrected by row ${ id }, `
          + 'typed after it in its session with no row named: ask for the ok again',
      })),
  ];

  return problems.length > 0
    ? { kind: 'problems', problems }
    : { kind: 'ok', ok: { kind: 'checked', row: ok.row } };
}

function problemsOf(problem: AgreementProblem): OkJudgement {
  return { kind: 'problems', problems: [problem] };
}
