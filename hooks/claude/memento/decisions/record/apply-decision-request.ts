import { getFirstLine } from '../../../../shared/get-first-line.ts';
import { appendDecisionRow } from '../../../../shared/decisions/append-decision-row.ts';
import type {
  DecisionRecordRow,
  NewDecisionRecordRow,
} from '../../../../shared/decisions/decision-row-kinds.ts';
import {
  getProposalLine,
  getRulesDirectories,
  type RulesDirectories,
} from '../../../shared/decisions/store/get-rules-directories.ts';
import { readDecisionRows } from '../../../../shared/decisions/read-decision-rows.ts';
import { findQuotedLine } from '../../../../shared/decisions/find-quoted-line.ts';
import { findRunDecision, type RunDecision } from './find-run-decision.ts';
import type { DecisionRequest } from '../../../../shared/decisions/parse-decision-args.ts';

const NO_ROW_NUMBER = 'record the answer with correct and no row number';
const NOTHING_TO_CONFIRM = 'so there is nothing to confirm';
const CANNOT_CONFIRM = 'so it cannot be confirmed';
const GO_ON = 'record nothing for this answer and go on';

// Where the command writes and reads, every path filled in by the hook that
// named the command: the person's record directory, the plugin's data dir
// with the afk run index, the session and the directory it opened in.
export interface DecisionTarget {
  readonly recordDirectory: string;
  readonly dataDir: string;
  readonly sessionId: string;
  readonly projectRoot: string;
}

export type Applied =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'failure'; readonly detail: string };

// The fields every row the command writes carries: the project, the session,
// the quote and the time of the line that holds it.
interface QuotedBase {
  readonly project: string;
  readonly session: string;
  readonly quote: string;
  readonly quoteTime: string;
}

interface Context {
  readonly target: DecisionTarget;
  readonly base: QuotedBase;
  readonly rules: RulesDirectories;
}

// The row to write and, for an answer to a run's decision row, the words
// naming that decision in the line that reports the write.
type NewRow =
  | { readonly kind: 'row'; readonly row: NewDecisionRecordRow; readonly answers?: string }
  | { readonly kind: 'failure'; readonly detail: string };

type ReadRecord =
  | { readonly kind: 'rows'; readonly rows: readonly DecisionRecordRow[] }
  | { readonly kind: 'failure'; readonly detail: string };

// Writes the request's row to the person's record at the ISO time and returns
// the lines the main agent reads, or why nothing was written. Every row
// quotes a line the person typed in the session and keeps that line's time;
// a confirmation of a run's decision row, and a correction that names a row
// by its id or a run's decision row by its number, quote a line typed after
// that row. A typed decision and a correction add the line asking for a
// rule; the person's ok to an agreement asks for none. Reads the prompt log,
// the person's record and, for a run's row, the run index and the run's
// record.jsonl; writes one row.
export function applyDecisionRequest(
  target: DecisionTarget,
  request: DecisionRequest,
  time: string,
): Applied {
  const { recordDirectory, sessionId, projectRoot } = target;
  const quoted = findQuotedLine(projectRoot, sessionId, request.quote);

  if (quoted.kind === 'failure') {
    return quoted;
  }

  const base = {
    project: projectRoot,
    session: sessionId,
    quote: request.quote,
    quoteTime: quoted.time,
  };
  const rules = getRulesDirectories(recordDirectory, projectRoot);
  const built = getRow({ target, base, rules }, request);

  if (built.kind === 'failure') {
    return built;
  }

  let id: string;

  try {
    id = appendDecisionRow(recordDirectory, built.row, time);
  } catch (error) {
    return {
      kind: 'failure',
      detail: `cannot write the decision record: ${ getFirstLine(error) }`,
    };
  }

  const { kind } = built.row;
  const proposal = kind === 'typed' || kind === 'correction'
    ? `${ getProposalLine(rules) }\n`
    : '';

  const answers = built.answers === undefined ? '' : ` ${ built.answers }`;

  return { kind: 'text', text: `recorded ${ kind } row ${ id }${ answers }\n${ proposal }` };
}

function getRow(context: Context, request: DecisionRequest): NewRow {
  switch (request.kind) {
    case 'decide': {
      const { question, choice } = request;

      return { kind: 'row', row: { ...context.base, kind: 'typed', question, choice } };
    }

    case 'agree':
      return { kind: 'row', row: { ...context.base, kind: 'agreement', choice: request.choice } };

    case 'correct':
      return getCorrection(context, request);
    case 'correct-run':
    case 'confirm-run':
      return getRunAnswer(context, request);
  }
}

function getCorrection(
  context: Context,
  request: Extract<DecisionRequest, { kind: 'correct' }>,
): NewRow {
  const { corrects, question, choice } = request;

  if (corrects !== undefined) {
    const read = readRecord(context.target.recordDirectory);

    if (read.kind === 'failure') {
      return read;
    }

    const corrected = read.rows.find((row) => row.id === corrects);

    if (corrected === undefined) {
      return {
        kind: 'failure',
        detail: `the decision record holds no row ${ corrects }; give an id the record holds`,
      };
    }

    // A row the command wrote was given when the person typed the line it
    // quotes, which can be before the row was written; any other row was
    // given when it was written. A run's model row can be corrected by its id
    // as well as by its number, so the rule holds for every kind.
    const said = 'quoteTime' in corrected ? corrected.quoteTime : corrected.time;
    const early = checkLater(context.base.quoteTime, `row ${ corrects }`, said);

    if (early !== undefined) {
      return early;
    }
  }

  return {
    kind: 'row',
    row: {
      ...context.base,
      kind: 'correction',
      choice,
      ...(question === undefined ? {} : { question }),
      ...(corrects === undefined ? {} : { corrects }),
    },
  };
}

function getRunAnswer(
  context: Context,
  request: Extract<DecisionRequest, { kind: 'correct-run' | 'confirm-run' }>,
): NewRow {
  const { target, base, rules } = context;
  const read = readRecord(target.recordDirectory);

  if (read.kind === 'failure') {
    return read;
  }

  const found = findRunDecision(target, request, read.rows);

  switch (found.kind) {
    case 'failure':
      return found;
    case 'unrecorded':
    case 'untimed':
      return { kind: 'failure', detail: getUnboundDetail(found, request.kind) };
    case 'proposal':
      return {
        kind: 'failure',
        detail: `${ found.label } is a rule proposal; when the person accepts it, write the rule `
          + `as a file in ${ found.scope === 'all' ? rules.person : rules.project }`,
      };
    case 'decision':
      break;
  }

  const early = checkLater(base.quoteTime, `decision row ${ String(request.row) }`, found.time);

  if (early !== undefined) {
    return early;
  }

  const { id, subject } = found.model;

  return {
    kind: 'row',
    row: request.kind === 'confirm-run'
      ? { ...base, kind: 'confirmation', confirms: id }
      : { ...base, kind: 'correction', choice: request.choice, corrects: id },
    // The run and the subject show which decision a number bound to, since
    // with no run named the number binds to a run the person did not name.
    answers: `for decision ${ String(request.row) } ${ JSON.stringify(subject) } of run ${
      found.run }`,
  };
}

// Why a number binds to no decision the command can answer, and what the main
// agent does with the answer instead: a correction still says what the person
// chose, so it is recorded with no number; an ok says nothing, and recorded
// as a correction it would outweigh the rest.
function getUnboundDetail(
  found: Extract<RunDecision, { kind: 'unrecorded' | 'untimed' }>,
  answer: Extract<DecisionRequest, { kind: 'correct-run' | 'confirm-run' }>['kind'],
): string {
  if (answer === 'correct-run') {
    return `${ found.cause }; ${ NO_ROW_NUMBER }`;
  }

  const unconfirmed = found.kind === 'unrecorded' ? NOTHING_TO_CONFIRM : CANNOT_CONFIRM;

  return `${ found.cause }, ${ unconfirmed }; ${ GO_ON }`;
}

// The rows of the person's record, or why the directory or a month file in it
// cannot be read: the person's files, not a defect of the program.
function readRecord(directory: string): ReadRecord {
  try {
    return { kind: 'rows', rows: readDecisionRows(directory).rows };
  } catch (error) {
    return {
      kind: 'failure',
      detail: `cannot read the decision record in ${ directory }: ${ getFirstLine(error) }; make `
        + 'the directory and its month files readable, then run the command again',
    };
  }
}

// Why a quoted line typed at quoteTime cannot answer the row named by label,
// given at rowTime: a line that is not later was typed before the person saw
// the row.
function checkLater(
  quoteTime: string,
  label: string,
  rowTime: string,
): Extract<NewRow, { kind: 'failure' }> | undefined {
  return Date.parse(quoteTime) <= Date.parse(rowTime)
    ? {
      kind: 'failure',
      detail: `the quoted line, typed at ${ quoteTime }, is not later than ${ label } of `
        + `${ rowTime }; quote the person's answer to it`,
    }
    : undefined;
}
