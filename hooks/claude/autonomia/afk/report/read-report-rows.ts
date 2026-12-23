import { readFileSync } from 'node:fs';
import { isRecord } from '../../../../shared/is-record.ts';
import { getLiveAsks } from '../record/get-live-asks.ts';
import { getStoredRow, type StoredRow } from '../../../shared/afk/record/read-run-rows.ts';
import {
  type ApiStepRow,
  type AskRow,
  type BackupRow,
  type DecisionRow,
  type DecisionSource,
  decisionSources,
  type DirectionRow,
  type HoldRow,
  type LimitRow,
  type QuestionRow,
  type RefuseRow,
  type RevisionRow,
  type RunRowKind,
  runRowKinds,
  type SkipRow,
} from '../state/run-row-kinds.ts';

// The rows the report shows, and the question rows its decisions answer; a
// judge, a judge-agent, a verdict or a check row is left out.
export type ReportRow =
  | RevisionRow
  | QuestionRow
  | DecisionRow
  | SkipRow
  | RefuseRow
  | HoldRow
  | BackupRow
  | ApiStepRow
  | DirectionRow
  | LimitRow;

export interface ReportRows {
  readonly rows: readonly ReportRow[];
  // Lines that are not a row of a known kind with its fields: counted for the
  // report, never fatal, so a damaged line costs one row and not the report.
  readonly unread: number;
  // The asks the run still waits on, as getLiveAsks gives them; an ask or a
  // reply row is no row the report shows by itself.
  readonly liveAsks: readonly AskRow[];
  // Every ask row of its form, live or ended, in the record's order.
  readonly asks: readonly AskRow[];
}

type Fields = Readonly<Record<string, unknown>>;

interface Base {
  readonly n: number;
  readonly time: string;
}

type Reader = (fields: Fields, base: Base) => ReportRow | undefined;

// A map, since the lint rule @typescript-eslint/naming-convention refuses the
// hyphen of api-step in an object literal's key, quoted or not.
const READERS: ReadonlyMap<RunRowKind, Reader> = new Map<RunRowKind, Reader>([
  ['revision', readRevision],
  ['question', readQuestion],
  ['decision', readDecision],
  ['skip', readSkip],
  ['refuse', readRefuse],
  ['hold', readHold],
  ['backup', readBackup],
  ['api-step', readApiStep],
  ['direction', readDirection],
  ['limit', readLimit],
]);

const SKIP_GUARDS = ['others', 'money', 'credentials'] as const;
const REFUSE_CAUSES = ['size', 'critical-path', 'not-literal', 'extract-target'] as const;
const LIMIT_PHASES = ['start', 'end'] as const;
const MISSING = 'ENOENT';

// The rows of the run's record.jsonl the report shows, in the record's order,
// its live asks and all its asks, from one read of the file; a missing file
// holds none.
export function readReportRows(recordPath: string): ReportRows {
  let text: string;

  try {
    text = readFileSync(recordPath, 'utf8');
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === MISSING) {
      return { rows: [], unread: 0, liveAsks: [], asks: [] };
    }

    throw error;
  }

  const lines = text.split('\n').filter((part) => part !== '').map(readLine);
  const stored = lines.map((line) => line.stored).filter((row) => row !== undefined);
  const shown = lines.map((line) => line.row);

  return {
    rows: shown.filter((row) => row !== undefined && row !== 'unread'),
    unread: shown.filter((row) => row === 'unread').length,
    liveAsks: getLiveAsks(stored),
    // Among ask rows alone no row ends an ask, so getLiveAsks gives each of
    // its form, by the one rule that reads an ask row.
    asks: getLiveAsks(stored.filter(({ kind }) => kind === 'ask')),
  };
}

// A line as the finish check's readRunRows keeps it, for getLiveAsks, and the
// row the report shows of it, undefined for a row of a kind it leaves out, or
// unread. The two rules differ, so a line the report counts unread, such as a
// reply with no time, still ends a wait as it does for the finish check.
function readLine(line: string): {
  readonly stored: StoredRow | undefined;
  readonly row: ReportRow | 'unread' | undefined;
} {
  let fields: unknown;

  try {
    fields = JSON.parse(line);
  } catch {
    return { stored: undefined, row: 'unread' };
  }

  if (!isRecord(fields)) {
    return { stored: undefined, row: 'unread' };
  }

  return { stored: getStoredRow(fields), row: readRow(fields) };
}

// A row the report shows, undefined for a row of a kind it leaves out, or
// unread.
function readRow(fields: Fields): ReportRow | 'unread' | undefined {
  const kind = runRowKinds.find((known) => known === fields.kind);
  const { n, time } = fields;

  if (kind === undefined || !isCount(n) || typeof time !== 'string') {
    return 'unread';
  }

  const reader = READERS.get(kind);

  if (reader === undefined) {
    return undefined;
  }

  return reader(fields, { n, time }) ?? 'unread';
}

function readRevision(fields: Fields, base: Base): RevisionRow | undefined {
  const { hash, reason } = fields;

  return typeof hash === 'string' && typeof reason === 'string'
    ? { ...base, kind: 'revision', hash, reason }
    : undefined;
}

function readQuestion(fields: Fields, base: Base): QuestionRow | undefined {
  const { text, options } = fields;

  return typeof text === 'string' && isTextList(options)
    ? { ...base, kind: 'question', text, options }
    : undefined;
}

function readDecision(fields: Fields, base: Base): DecisionRow | undefined {
  const { subject, choice, reason, wayBack, publicInterface, question } = fields;
  const source = readSource(fields);
  const hasFields = typeof subject === 'string' && typeof choice === 'string'
    && typeof reason === 'string' && typeof wayBack === 'string'
    && typeof publicInterface === 'boolean' && source !== undefined;

  if (!hasFields || (question !== undefined && !isCount(question))) {
    return undefined;
  }

  const row: DecisionRow = {
    ...base, kind: 'decision', ...source, subject, choice, reason, wayBack, publicInterface,
  };

  return question === undefined ? row : { ...row, question };
}

// A precedent source with its ids in the person's decision record, one at
// least; any other source with none.
function readSource(fields: Fields): DecisionSource | undefined {
  const source = findIn(decisionSources, fields.source);
  const { precedents } = fields;

  if (source === 'precedent') {
    return isTextList(precedents) && precedents.length > 0 ? { source, precedents } : undefined;
  }

  return source === undefined || precedents !== undefined ? undefined : { source };
}

function readSkip(fields: Fields, base: Base): SkipRow | undefined {
  const { command, reason } = fields;
  const guard = findIn(SKIP_GUARDS, fields.guard);

  return guard !== undefined && typeof command === 'string' && typeof reason === 'string'
    ? { ...base, kind: 'skip', guard, command, reason }
    : undefined;
}

function readRefuse(fields: Fields, base: Base): RefuseRow | undefined {
  const { guard, command, reason } = fields;
  const cause = findIn(REFUSE_CAUSES, fields.cause);
  const hasFields = guard === 'no-backup' && cause !== undefined
    && typeof command === 'string' && typeof reason === 'string';

  return hasFields ? { ...base, kind: 'refuse', guard, cause, command, reason } : undefined;
}

function readHold(fields: Fields, base: Base): HoldRow | undefined {
  const { item, row } = fields;

  return typeof item === 'string' && isCount(row)
    ? { ...base, kind: 'hold', item, row }
    : undefined;
}

function readBackup(fields: Fields, base: Base): BackupRow | undefined {
  const { original, copy, bytes } = fields;

  return typeof original === 'string' && typeof copy === 'string' && isCount(bytes)
    ? { ...base, kind: 'backup', original, copy, bytes }
    : undefined;
}

function readApiStep(fields: Fields, base: Base): ApiStepRow | undefined {
  const { command } = fields;

  return typeof command === 'string' ? { ...base, kind: 'api-step', command } : undefined;
}

// A direction row with its stand, drift and next, and its spent and previous
// when it holds them.
function readDirection(fields: Fields, base: Base): DirectionRow | undefined {
  const { stand, spent, drift, next, previous } = fields;
  const hasFields = typeof stand === 'string' && typeof drift === 'string'
    && typeof next === 'string';

  if (
    !hasFields || (spent !== undefined && typeof spent !== 'string')
    || (previous !== undefined && typeof previous !== 'string')
  ) {
    return undefined;
  }

  return {
    ...base,
    kind: 'direction',
    stand,
    ...(spent === undefined ? {} : { spent }),
    drift,
    next,
    ...(previous === undefined ? {} : { previous }),
  };
}

// A limit row of its phase with its lines or, in their place, its cause.
function readLimit(fields: Fields, base: Base): LimitRow | undefined {
  const phase = findIn(LIMIT_PHASES, fields.phase);
  const { lines, cause } = fields;

  if (phase === undefined) {
    return undefined;
  }

  if (isTextList(lines) && cause === undefined) {
    return { ...base, kind: 'limit', phase, lines };
  }

  return typeof cause === 'string' && lines === undefined
    ? { ...base, kind: 'limit', phase, cause }
    : undefined;
}

function findIn<T extends string>(values: readonly T[], value: unknown): T | undefined {
  return values.find((known) => known === value);
}

function isTextList(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((part) => typeof part === 'string');
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}
