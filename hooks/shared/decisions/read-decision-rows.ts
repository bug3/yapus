import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isRecord } from '../is-record.ts';
import {
  BOX_FORMS,
  type BoxOption,
  type DecisionRecordRow,
  type DecisionRowKind,
  decisionRowKinds,
  lessonHomes,
} from './decision-row-kinds.ts';
import { MONTH_FILE_NAME } from './get-month-file.ts';

// The rows of every month file, oldest month first and each in file order,
// and the count of lines that are not a row this version reads.
export interface DecisionRows {
  readonly rows: readonly DecisionRecordRow[];
  readonly unreadable: number;
}

type Fields = Readonly<Record<string, unknown>>;

// The common fields of a row; a row of every kind holds them.
type Base = Pick<DecisionRecordRow, 'id' | 'n' | 'time' | 'project' | 'session' | 'origin'>;

const MISSING = 'ENOENT';

// The rows of the record directory: none when the directory does not exist.
// A line that is not a JSON object of a known kind with every field of that
// kind is skipped and counted, so one torn line hides no other row; an empty
// line is neither. A directory or a file that exists but cannot be read
// throws.
export function readDecisionRows(directory: string): DecisionRows {
  const lines = listMonthFiles(directory)
    .flatMap((name) => readFileSync(join(directory, name), 'utf8').split('\n'))
    .filter((line) => line !== '');
  const rows = lines.map(parseRow).filter((row) => row !== undefined);

  return { rows, unreadable: lines.length - rows.length };
}

function listMonthFiles(directory: string): readonly string[] {
  try {
    return readdirSync(directory).filter((name) => MONTH_FILE_NAME.test(name)).sort();
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === MISSING) {
      return [];
    }

    throw error;
  }
}

function parseRow(line: string): DecisionRecordRow | undefined {
  let fields: unknown;

  try {
    fields = JSON.parse(line);
  } catch {
    return undefined;
  }

  if (!isRecord(fields)) {
    return undefined;
  }

  const base = parseBase(fields);
  const kind = decisionRowKinds.find((known) => known === fields.kind);

  return base === undefined || kind === undefined ? undefined : parseKind(kind, base, fields);
}

function parseKind(
  kind: DecisionRowKind,
  base: Base,
  fields: Fields,
): DecisionRecordRow | undefined {
  switch (kind) {
    case 'box': {
      return parseBox(base, fields);
    }

    case 'typed': {
      return parseTyped(base, fields);
    }

    case 'correction': {
      return parseCorrection(base, fields);
    }

    case 'confirmation': {
      return parseConfirmation(base, fields);
    }

    case 'model': {
      return parseModel(base, fields);
    }

    case 'agreement': {
      return parseAgreement(base, fields);
    }

    case 'lesson': {
      return parseLesson(base, fields);
    }
  }
}

function parseBase(fields: Fields): Base | undefined {
  const { id, n, time, project, session, origin } = fields;

  if (
    !isString(id) || !isNumber(n) || !isTime(time) || !isString(project) || !isString(session)
    || !isOptional(origin, isString)
  ) {
    return undefined;
  }

  return { id, n, time, project, session, ...(origin === undefined ? {} : { origin }) };
}

function parseBox(base: Base, fields: Fields): DecisionRecordRow | undefined {
  const { question, header, options, multiSelect, recommended, answer, notes } = fields;
  const form = BOX_FORMS.find((known) => known === fields.form);

  if (
    !isString(question) || !isString(header) || !isOptions(options)
    || typeof multiSelect !== 'boolean' || !isStrings(recommended)
    || !(isString(answer) || isStrings(answer)) || !isOptional(notes, isString)
    || form === undefined
  ) {
    return undefined;
  }

  return {
    ...base,
    kind: 'box',
    question,
    header,
    options,
    multiSelect,
    recommended,
    answer,
    ...(notes === undefined ? {} : { notes }),
    form,
  };
}

function parseTyped(base: Base, fields: Fields): DecisionRecordRow | undefined {
  const { question, choice, quote, quoteTime } = fields;

  return isString(question) && isString(choice) && isString(quote) && isTime(quoteTime)
    ? { ...base, kind: 'typed', question, choice, quote, quoteTime }
    : undefined;
}

function parseCorrection(base: Base, fields: Fields): DecisionRecordRow | undefined {
  const { choice, quote, quoteTime, question, corrects } = fields;

  if (
    !isString(choice) || !isString(quote) || !isTime(quoteTime)
    || !isOptional(question, isString) || !isOptional(corrects, isString)
  ) {
    return undefined;
  }

  return {
    ...base,
    kind: 'correction',
    choice,
    quote,
    quoteTime,
    ...(question === undefined ? {} : { question }),
    ...(corrects === undefined ? {} : { corrects }),
  };
}

function parseConfirmation(base: Base, fields: Fields): DecisionRecordRow | undefined {
  const { confirms, quote, quoteTime } = fields;

  return isString(confirms) && isString(quote) && isTime(quoteTime)
    ? { ...base, kind: 'confirmation', confirms, quote, quoteTime }
    : undefined;
}

function parseModel(base: Base, fields: Fields): DecisionRecordRow | undefined {
  const { run, runRow, subject, choice, reason, source, question } = fields;

  if (
    !isString(run) || !isNumber(runRow) || !isString(subject) || !isString(choice)
    || !isString(reason) || !isString(source) || !isOptional(question, isString)
  ) {
    return undefined;
  }

  return {
    ...base,
    kind: 'model',
    run,
    runRow,
    subject,
    choice,
    reason,
    source,
    ...(question === undefined ? {} : { question }),
  };
}

function parseAgreement(base: Base, fields: Fields): DecisionRecordRow | undefined {
  const { choice, quote, quoteTime } = fields;

  return isString(choice) && isString(quote) && isTime(quoteTime)
    ? { ...base, kind: 'agreement', choice, quote, quoteTime }
    : undefined;
}

function parseLesson(base: Base, fields: Fields): DecisionRecordRow | undefined {
  const { lessonOf, path, reason } = fields;
  const home = lessonHomes.find((known) => known === fields.home);

  if (
    !isString(lessonOf) || home === undefined || !isOptional(path, isString)
    || !isString(reason)
  ) {
    return undefined;
  }

  return {
    ...base,
    kind: 'lesson',
    lessonOf,
    home,
    ...(path === undefined ? {} : { path }),
    reason,
  };
}

function isOptions(value: unknown): value is readonly BoxOption[] {
  return Array.isArray(value) && value.every((option) => isRecord(option)
    && isString(option.label) && isString(option.description));
}

function isStrings(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((entry) => isString(entry));
}

function isOptional<T>(
  value: unknown,
  isOfType: (value: unknown) => value is T,
): value is T | undefined {
  return value === undefined || isOfType(value);
}

function isString(value: unknown): value is string {
  return typeof value === 'string';
}

// A whole number from 1, as row numbers are.
function isNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;
}

function isTime(value: unknown): value is string {
  return typeof value === 'string' && !Number.isNaN(Date.parse(value));
}
