import { hashText } from '../files/hash-text.ts';
import { KIND_ID_FORM } from './read-point-kinds.ts';

const pointStates = ['agreed', 'deferred', 'not arising'] as const;

export type PointState = (typeof pointStates)[number];

// A line of the Points section: its id, such as P3, its line from 1, its
// kind as written, its state and whether an agreed point names evidence.
export interface Point {
  readonly id: string;
  readonly line: number;
  readonly kind: string;
  readonly state: PointState;
  readonly evidence: boolean;
}

export interface AgreementProblem {
  readonly line?: number;
  readonly detail: string;
}

// agreement.md as read: its points, the row its Ok section cites, the choice
// the person's ok must record for this text, and the problems of its form.
export interface ParsedAgreement {
  readonly points: readonly Point[];
  readonly ok: { readonly line: number; readonly row: string } | undefined;
  readonly okChoice: string;
  readonly problems: readonly AgreementProblem[];
}

// A line with its number from 1 and the heading of the section it lies in.
interface SectionLine {
  readonly line: number;
  readonly text: string;
  readonly heading: string | undefined;
}

type PointReading =
  | { readonly kind: 'point'; readonly point: Point }
  | { readonly kind: 'problem'; readonly problem: AgreementProblem };

type BodyReading =
  | { readonly kind: 'fields'; readonly evidence: boolean }
  | { readonly kind: 'problem'; readonly detail: string };

// The heading of the section that cites the ok row.
export const OK = '## Ok';

const HEADING = '## ';
const WORK = '## Work';
const POINTS = '## Points';
const POINT_LINE = new RegExp(
  String.raw`^- (P[1-9]\d*)\. (${ KIND_ID_FORM }), (agreed|deferred|not arising): (.+)$`,
  'u',
);

// A line that opens as a point does, whatever follows.
const POINT_START = /^- (P[1-9]\d*)\. /u;
const OK_LINE = /^- Row (\d{4}-\d{2}:[1-9]\d*)$/u;
const SOURCE = '; source: ';
const EVIDENCE = '; evidence: ';
const RULE = '; rule: ';
const DECIDES = '; decides: ';
const CHOICE_PREFIX = 'agreement ';
// The ok's choice names the text by the first 12 hex digits of its hash.
const CHOICE_HASH_LENGTH = 12;
const POINT_FORM = '- P<n>. <kind>, agreed|deferred|not arising: <text>';
const OK_FORM = '- Row <YYYY-MM>:<n>';
const SOURCE_FORM = `${ SOURCE }<where the answer comes from>`;
const DECIDES_FORM = `${ DECIDES }<who decides it then>`;
const RULE_FORM = `${ RULE }<the rule or the moment that decides it>${ DECIDES_FORM }`;

// Reads the form of agreement.md: a Work section with a line, a Points
// section of point lines with distinct ids and the fields their states need,
// and an Ok section of at most one row line; a point that breaks its form is
// a problem and not a point, and so is a point line in another section, which
// would otherwise stay open unseen. Whether the points cover the kinds and the ok
// row holds is checkAgreement's to judge.
export function parseAgreement(text: string): ParsedAgreement {
  const lines = readLines(text);
  const filled = getSectionLines(lines, POINTS).filter(isFilled);
  const repeats = getRepeatProblems(filled);
  const readings = filled.map(readPointLine);
  const read = readings.flatMap((reading) => reading.kind === 'point' ? [reading.point] : []);

  return {
    points: read.filter((point) => !repeats.some(({ line }) => line === point.line)),
    ok: readOk(lines),
    okChoice: getOkChoice(lines),
    problems: [
      ...getWorkProblems(lines),
      ...(hasHeading(lines, POINTS) ? [] : [{ detail: `no ${ POINTS } section` }]),
      ...readings.flatMap((reading) => reading.kind === 'problem' ? [reading.problem] : []),
      ...repeats,
      ...getStrayProblems(lines),
      ...getOkProblems(lines),
    ],
  };
}

function getStrayProblems(lines: readonly SectionLine[]): readonly AgreementProblem[] {
  return lines.filter(({ heading }) => heading !== POINTS).flatMap(({ line, text }) => {
    const id = POINT_START.exec(text)?.[1];

    return id === undefined
      ? [] : [{ line, detail: `${ id } stands outside ${ POINTS }; move it there` }];
  });
}

// A problem on each line of the point line form whose id an earlier such line
// holds, naming that earlier line, whether or not the fields of either hold.
function getRepeatProblems(filled: readonly SectionLine[]): readonly AgreementProblem[] {
  const ids = filled.map(({ line, text }) => ({ line, id: POINT_LINE.exec(text)?.[1] }));

  return ids.flatMap((entry) => {
    const first = ids.find(({ id }) => id === entry.id);

    if (entry.id === undefined || first === undefined || first === entry) {
      return [];
    }

    return [{
      line: entry.line,
      detail: `${ entry.id } given twice, first at line ${ String(first.line) }`,
    }];
  });
}

function readLines(text: string): readonly SectionLine[] {
  const texts = text.split('\n').map((line) => line.trimEnd());

  return texts.map((line, index) => ({
    line: index + 1,
    text: line,
    heading: texts.slice(0, index + 1).findLast(isHeading),
  }));
}

function isHeading(text: string): boolean {
  return text.startsWith(HEADING);
}

function hasHeading(lines: readonly SectionLine[], heading: string): boolean {
  return lines.some(({ text }) => text === heading);
}

// The lines under every heading of that text, the headings left out.
function getSectionLines(lines: readonly SectionLine[], heading: string): readonly SectionLine[] {
  return lines.filter((line) => line.heading === heading && !isHeading(line.text));
}

function isFilled(line: SectionLine): boolean {
  return line.text !== '';
}

function getWorkProblems(lines: readonly SectionLine[]): readonly AgreementProblem[] {
  const heading = lines.find(({ text }) => text === WORK);

  if (heading === undefined) {
    return [{ detail: `no ${ WORK } section` }];
  }

  return getSectionLines(lines, WORK).some(isFilled)
    ? []
    : [{ line: heading.line, detail: `${ WORK } holds no line` }];
}

function readPointLine({ line, text }: SectionLine): PointReading {
  const [, id, kind, stateText, body] = POINT_LINE.exec(text) ?? [];
  const state = pointStates.find((known) => known === stateText);

  if (id === undefined || kind === undefined || state === undefined || body === undefined) {
    return { kind: 'problem', problem: { line, detail: `not a point line: ${ POINT_FORM }` } };
  }

  const fields = readBody(id, state, body);

  return fields.kind === 'problem'
    ? { kind: 'problem', problem: { line, detail: fields.detail } }
    : { kind: 'point', point: { id, line, kind, state, evidence: fields.evidence } };
}

function readBody(id: string, state: PointState, body: string): BodyReading {
  switch (state) {
    case 'agreed':
      return readAgreed(id, body);
    case 'deferred':
      return readDeferred(id, body);
    case 'not arising':
      return { kind: 'fields', evidence: false };
  }
}

function readAgreed(id: string, body: string): BodyReading {
  const [rest, source] = splitLast(body, SOURCE);

  if (source === undefined || source.trim() === '') {
    return {
      kind: 'problem',
      detail: `agreed point ${ id } names no source: end it in ${ SOURCE_FORM }`,
    };
  }

  const [answer, evidence] = splitLast(rest, EVIDENCE);

  if (evidence?.trim() === '') {
    return { kind: 'problem', detail: `agreed point ${ id } has an empty evidence` };
  }

  return answer.trim() === ''
    ? { kind: 'problem', detail: `agreed point ${ id } gives no answer before its fields` }
    : { kind: 'fields', evidence: evidence !== undefined };
}

// The decider is the last field and the rule the one before it, so a line
// with neither gets the hint of the whole form.
function readDeferred(id: string, body: string): BodyReading {
  const [ruled, decider] = splitLast(body, DECIDES);
  const [rest, rule] = splitLast(ruled, RULE);

  if (rule === undefined || rule.trim() === '') {
    return {
      kind: 'problem',
      detail: `deferred point ${ id } names no rule: end it in ${ RULE_FORM }`,
    };
  }

  if (decider === undefined || decider.trim() === '') {
    return {
      kind: 'problem',
      detail: `deferred point ${ id } names no decider: end it in ${ DECIDES_FORM }`,
    };
  }

  return rest.trim() === ''
    ? { kind: 'problem', detail: `deferred point ${ id } says nothing before its rule` }
    : { kind: 'fields', evidence: false };
}

// The text before the last occurrence of the separator and the text after
// it; the whole text and undefined when it does not occur.
function splitLast(text: string, separator: string): readonly [string, string | undefined] {
  const index = text.lastIndexOf(separator);

  return index === -1
    ? [text, undefined]
    : [text.slice(0, index), text.slice(index + separator.length)];
}

// The first filled line of the Ok section, when it is a row line; a second
// line or a line of another form is a problem of getOkProblems.
function readOk(lines: readonly SectionLine[]): ParsedAgreement['ok'] {
  const first = getSectionLines(lines, OK).find(isFilled);
  const row = first === undefined ? undefined : OK_LINE.exec(first.text)?.[1];

  return first === undefined || row === undefined ? undefined : { line: first.line, row };
}

function getOkProblems(lines: readonly SectionLine[]): readonly AgreementProblem[] {
  const filled = getSectionLines(lines, OK).filter(isFilled);

  return [
    ...filled.filter(({ text }) => !OK_LINE.test(text))
      .map(({ line }) => ({ line, detail: `not a row line: ${ OK_FORM }` })),
    ...filled.slice(1).map(({ line }) => ({ line, detail: `${ OK } holds more than one line` })),
  ];
}

// The hash leaves out every Ok section with its heading, so that writing the
// ok's row id does not change it, and the empty lines at the end of the text,
// so that a trailing newline does not either.
function getOkChoice(lines: readonly SectionLine[]): string {
  const kept = lines.filter(({ heading }) => heading !== OK).map(({ text }) => text);
  const end = kept.findLastIndex((text) => text !== '') + 1;
  const hash = hashText(kept.slice(0, end).join('\n'));

  return `${ CHOICE_PREFIX }${ hash.slice(0, CHOICE_HASH_LENGTH) }`;
}
