import assert from 'node:assert/strict';
import { test } from 'node:test';
import type {
  AgreementRow,
  DecisionRecordRow,
} from '../../../../../../hooks/claude/delegator/decisions/store/decision-row-kinds.ts';
import {
  checkAgreement,
  type OkRecord,
} from '../../../../../../hooks/claude/delegator/discussion/check/check-agreement.ts';
import {
  type ParsedAgreement,
  parseAgreement,
} from '../../../../../../hooks/claude/delegator/discussion/check/parse-agreement.ts';
import type {
  PointKind,
} from '../../../../../../hooks/claude/delegator/discussion/read-point-kinds.ts';

const KINDS: readonly PointKind[] = [
  { id: 'finish', text: 'Where the work ends.', evidence: true },
  { id: 'out', text: 'What stays out.', evidence: false },
];
const OK_ROW = '2026-12:21';
const OK = ['## Ok', '', `- Row ${ OK_ROW }`];
const FINISH = '- P1. finish, agreed: the check passes; evidence: npm test; source: the person';
const OUT = '- P2. out, deferred: the README; rule: the person names it on return';
const BASE = {
  n: 21,
  time: '2026-12-03T05:00:00.000Z',
  project: '/project',
  session: 'session',
};
const UNREACHED: OkRecord = { kind: 'unreached', cause: 'no record directory' };
const NOT_CHECKED = {
  kind: 'agreed',
  points: 2,
  ok: { kind: 'not-checked', cause: 'no record directory' },
};

function agreement(points: readonly string[], ok: readonly string[] = OK): ParsedAgreement {
  return parseAgreement(
    ['## Work', '', 'Add a check.', '', '## Points', '', ...points, '', ...ok, ''].join('\n'),
  );
}

function agreementRow(choice: string, id = OK_ROW): AgreementRow {
  return {
    ...BASE,
    id,
    kind: 'agreement',
    choice,
    quote: 'ok',
    quoteTime: '2026-12-03T04:59:00.000Z',
  };
}

function rows(...recorded: readonly DecisionRecordRow[]): OkRecord {
  return { kind: 'rows', rows: recorded };
}

function okRecord(parsed: ParsedAgreement): OkRecord {
  return rows(agreementRow(parsed.okChoice));
}

test('agrees an agreement of every kind with an agreement ok of its choice', () => {
  const parsed = agreement([FINISH, OUT]);

  assert.deepEqual(checkAgreement(parsed, KINDS, okRecord(parsed)), {
    kind: 'agreed',
    points: 2,
    ok: { kind: 'checked', row: OK_ROW },
  });
});

test('agrees with the ok not checked and its cause for an unreached record', () => {
  assert.deepEqual(checkAgreement(agreement([FINISH, OUT]), KINDS, UNREACHED), NOT_CHECKED);
});

test('agrees without an ok line for an unreached record', () => {
  assert.deepEqual(checkAgreement(agreement([FINISH, OUT], []), KINDS, UNREACHED), NOT_CHECKED);
});

test('keeps the form problems of the parsed agreement', () => {
  const parsed = agreement([FINISH, OUT, '- P3. out agreed: the README']);

  assert.deepEqual(checkAgreement(parsed, KINDS, okRecord(parsed)), {
    kind: 'problems',
    problems: [{
      line: 9,
      detail: 'not a point line: - P<n>. <kind>, agreed|deferred|not arising: <text>',
    }],
  });
});

test('fails on a point of an unknown kind', () => {
  const parsed = agreement([FINISH, OUT, '- P3. budget, not arising: none']);

  assert.deepEqual(checkAgreement(parsed, KINDS, okRecord(parsed)), {
    kind: 'problems',
    problems: [{
      line: 9,
      detail: 'point P3 names the unknown kind budget: name one of finish, out',
    }],
  });
});

test('fails on a kind no point covers', () => {
  const parsed = agreement([FINISH]);

  assert.deepEqual(checkAgreement(parsed, KINDS, okRecord(parsed)), {
    kind: 'problems',
    problems: [{ detail: 'no point of the kind out: agree it, defer it or mark it not arising' }],
  });
});

test('fails on an agreed finish point without evidence', () => {
  const parsed = agreement(['- P1. finish, agreed: the check passes; source: the person', OUT]);

  assert.deepEqual(checkAgreement(parsed, KINDS, okRecord(parsed)), {
    kind: 'problems',
    problems: [{
      line: 7,
      detail: 'agreed point P1 of the kind finish names no evidence: '
        + 'put ; evidence: <the command, or what the person will see> before its source',
    }],
  });
});

test('needs no evidence of a finish point that is deferred or not arising', () => {
  const parsed = agreement([
    '- P1. finish, deferred: the last line; rule: the review names it',
    '- P3. finish, not arising: none',
    OUT,
  ]);

  assert.equal(checkAgreement(parsed, KINDS, okRecord(parsed)).kind, 'agreed');
});

test('fails on no ok with the record reached and names the choice to record', () => {
  const parsed = agreement([FINISH, OUT], []);

  assert.deepEqual(checkAgreement(parsed, KINDS, rows()), {
    kind: 'problems',
    problems: [{
      detail: `no ok: record the person's ok with the choice ${ parsed.okChoice } `
        + 'and write its row under ## Ok',
    }],
  });
});

test('fails on an ok row the record lacks', () => {
  const parsed = agreement([FINISH, OUT]);
  const other = agreementRow(parsed.okChoice, '2026-12:22');

  assert.deepEqual(checkAgreement(parsed, KINDS, rows(other)), {
    kind: 'problems',
    problems: [{ line: 12, detail: 'row 2026-12:21 is not in the decision record' }],
  });
});

test('fails on a box row cited as the ok', () => {
  const parsed = agreement([FINISH, OUT]);
  const box: DecisionRecordRow = {
    ...BASE,
    id: OK_ROW,
    kind: 'box',
    question: 'Is the agreement right?',
    header: 'Agreement',
    options: [{ label: parsed.okChoice, description: 'ok' }],
    multiSelect: false,
    recommended: [parsed.okChoice],
    answer: parsed.okChoice,
    form: 'took-recommended',
  };

  assert.deepEqual(checkAgreement(parsed, KINDS, rows(box)), {
    kind: 'problems',
    problems: [{
      line: 12,
      detail: "row 2026-12:21 is a box row: the person's ok must be an agreement row",
    }],
  });
});

test('fails on a typed row cited as the ok', () => {
  const parsed = agreement([FINISH, OUT]);
  const typed: DecisionRecordRow = {
    ...agreementRow(parsed.okChoice),
    kind: 'typed',
    question: 'Is the agreement right?',
  };

  assert.deepEqual(checkAgreement(parsed, KINDS, rows(typed)), {
    kind: 'problems',
    problems: [{
      line: 12,
      detail: "row 2026-12:21 is a typed row: the person's ok must be an agreement row",
    }],
  });
});

test('fails on an ok given to another text of the agreement', () => {
  const earlier = agreement([FINISH, OUT]);
  const parsed = agreement([FINISH, '- P2. out, agreed: the README; source: the person']);

  assert.notEqual(earlier.okChoice, parsed.okChoice);
  assert.deepEqual(checkAgreement(parsed, KINDS, okRecord(earlier)), {
    kind: 'problems',
    problems: [{
      line: 12,
      detail: `row 2026-12:21 records the choice ${ earlier.okChoice }, not ${ parsed.okChoice }: `
        + 'the text changed after the ok; ask for the ok again',
    }],
  });
});

test('fails on a correction row naming the ok row', () => {
  const parsed = agreement([FINISH, OUT]);
  const correction: DecisionRecordRow = {
    ...BASE,
    id: '2026-12:22',
    n: 22,
    kind: 'correction',
    choice: 'not yet',
    quote: 'wait',
    quoteTime: '2026-12-03T05:01:00.000Z',
    corrects: OK_ROW,
  };
  const record = rows(agreementRow(parsed.okChoice), correction);

  assert.deepEqual(checkAgreement(parsed, KINDS, record), {
    kind: 'problems',
    problems: [{
      line: 12,
      detail: 'row 2026-12:21 is corrected by row 2026-12:22: ask for the ok again',
    }],
  });
});

test('accepts a correction row naming another row', () => {
  const parsed = agreement([FINISH, OUT]);
  const correction: DecisionRecordRow = {
    ...BASE,
    id: '2026-12:22',
    n: 22,
    kind: 'correction',
    choice: 'YAML',
    quote: 'YAML instead',
    quoteTime: '2026-12-03T05:01:00.000Z',
    corrects: '2026-12:20',
  };

  assert.equal(
    checkAgreement(parsed, KINDS, rows(agreementRow(parsed.okChoice), correction)).kind,
    'agreed',
  );
});

function unnamedCorrection(
  session: string,
  quoteTime = '2026-12-03T05:01:00.000Z',
): DecisionRecordRow {
  return {
    ...BASE,
    id: '2026-12:22',
    n: 22,
    session,
    kind: 'correction',
    choice: 'not yet',
    quote: 'wait',
    quoteTime,
  };
}

test('fails on a correction naming no row typed after the ok in its session', () => {
  const parsed = agreement([FINISH, OUT]);
  const record = rows(agreementRow(parsed.okChoice), unnamedCorrection(BASE.session));

  assert.deepEqual(checkAgreement(parsed, KINDS, record), {
    kind: 'problems',
    problems: [{
      line: 12,
      detail: 'row 2026-12:21 may be corrected by row 2026-12:22, '
        + 'typed after it in its session with no row named: ask for the ok again',
    }],
  });
});

test('accepts a correction naming no row of another session', () => {
  const parsed = agreement([FINISH, OUT]);
  const record = rows(agreementRow(parsed.okChoice), unnamedCorrection('other session'));

  assert.equal(checkAgreement(parsed, KINDS, record).kind, 'agreed');
});

test('accepts a correction naming no row typed before the ok in its session', () => {
  const parsed = agreement([FINISH, OUT]);
  const record = rows(
    agreementRow(parsed.okChoice),
    unnamedCorrection(BASE.session, '2026-12-03T04:58:00.000Z'),
  );

  assert.equal(checkAgreement(parsed, KINDS, record).kind, 'agreed');
});
