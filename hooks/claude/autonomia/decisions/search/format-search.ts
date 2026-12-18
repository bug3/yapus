import { basename } from 'node:path';
import type { DecisionRecordRow } from '../../../../shared/decisions/decision-row-kinds.ts';
import type { ShownDecision, ShownRow } from './classify-decisions.ts';

// The most rows a search prints; the rest are counted.
const SHOWN_LIMIT = 20;
const DATE_LENGTH = 'YYYY-MM-DD'.length;
const THIS_PROJECT = 'this project';
const NO_QUESTION = '(question not recorded)';
const ANSWER_SEPARATOR = ', ';
// Every run of white space, line terminators of every kind included: \s
// covers \r, U+2028 and U+2029, and U+0085 is added. A twin of toOneLine in
// hooks/claude/shared/afk/report/format-code.ts, copied since afk/record
// imports this search, so the search imports nothing from afk/.
const WHITE_SPACE = /[\s\u0085]+/gu;

// The search's rows as text, one line per row in the order given, at most
// 20, each with its id, its class, `this project` or the last part of its
// project's path, its UTC date, its question, its answer or choice and the
// person's quote when it has one; then the count of rows left out. With no
// row, the line that says none matches.
export function formatSearch(found: readonly ShownDecision[], project: string): string {
  if (found.length === 0) {
    return 'no decision of the record matches\n';
  }

  const lines = found.slice(0, SHOWN_LIMIT).map((decision) => formatDecision(decision, project));
  const leftOut = found.length - lines.length;

  return [
    ...lines,
    ...(leftOut > 0 ? [`matching rows left out: ${ String(leftOut) }`] : []),
    '',
  ].join('\n');
}

function formatDecision(decision: ShownDecision, project: string): string {
  const { row, searchClass } = decision;
  const place = row.project === project ? THIS_PROJECT : getProjectName(row.project);
  const date = new Date(row.time).toISOString().slice(0, DATE_LENGTH);
  const question = toOneLine(getQuestion([row, ...decision.corrected]) ?? NO_QUESTION);
  const quote = getQuote(row);
  const quoted = quote === undefined ? '' : ` (quote: "${ toOneLine(quote) }")`;

  return `${ row.id } ${ searchClass }, ${ place }, ${ date }: ${ question } -> `
    + `${ toOneLine(getAnswer(row)) }${ quoted }`;
}

function getProjectName(project: string): string {
  const name = basename(project);

  return name === '' ? project : name;
}

// The first question the rows hold: a correction that names none shows the
// question of the row it stands in place of.
function getQuestion(rows: readonly DecisionRecordRow[]): string | undefined {
  return rows.map((row) => getOwnQuestion(row)).find((question) => question !== undefined);
}

function getOwnQuestion(row: DecisionRecordRow): string | undefined {
  switch (row.kind) {
    case 'box':
    case 'typed':
    case 'correction':
      return row.question;
    case 'confirmation':
    case 'agreement':
    case 'lesson':
      return undefined;
    case 'model':
      return row.question ?? row.subject;
  }
}

function getAnswer(row: ShownRow): string {
  switch (row.kind) {
    case 'box':
      return typeof row.answer === 'string' ? row.answer : row.answer.join(ANSWER_SEPARATOR);
    case 'typed':
    case 'correction':
    case 'model':
      return row.choice;
  }
}

function getQuote(row: ShownRow): string | undefined {
  switch (row.kind) {
    case 'typed':
    case 'correction':
      return row.quote;
    case 'box':
    case 'model':
      return undefined;
  }
}

function toOneLine(text: string): string {
  return text.replace(WHITE_SPACE, ' ').trim();
}
