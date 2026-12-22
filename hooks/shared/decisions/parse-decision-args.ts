import { type LessonHome, lessonHomes } from './decision-row-kinds.ts';

// What the person's command asks to write: a decision the person typed; the
// person's ok to an agreement, typed or picked in a question box; a
// correction, of a row the record holds or of none; a correction or a
// confirmation of a decision row of an afk run, the run named by its
// directory's name or else the session's last run of the project, or the
// project's last run when the session has none; or where the lesson of a row
// went, which quotes no line the person typed.
// The sorting request prints the lesson steps without writing a row.
export type DecisionRequest =
  | { readonly kind: 'sorting' }
  | {
    readonly kind: 'decide';
    readonly question: string;
    readonly choice: string;
    readonly quote: string;
  }
  | {
    readonly kind: 'agree';
    readonly choice: string;
    readonly quote: string;
  }
  | {
    readonly kind: 'agree-box';
    readonly choice: string;
    readonly answer: string;
  }
  | {
    readonly kind: 'correct';
    readonly choice: string;
    readonly quote: string;
    readonly question?: string;
    readonly corrects?: string;
  }
  | {
    readonly kind: 'correct-run';
    readonly row: number;
    readonly choice: string;
    readonly quote: string;
    readonly run?: string;
  }
  | {
    readonly kind: 'confirm-run';
    readonly row: number;
    readonly quote: string;
    readonly run?: string;
  }
  | {
    readonly kind: 'lesson';
    readonly row: string;
    readonly home: LessonHome;
    readonly path?: string;
    readonly reason: string;
  };

// The request, or why the arguments are none: the usage, or a missing quote,
// which is named apart since every row but a lesson needs the person's words.
export type ParsedDecision =
  | { readonly kind: 'request'; readonly request: DecisionRequest }
  | { readonly kind: 'usage' }
  | { readonly kind: 'no-quote' };

const ROW_NUMBER = /^[1-9]\d*$/u;
const QUOTE = '--quote';
const ANSWER = '--answer';
const DECIDE_VALUES = new Set(['--question', '--choice', QUOTE]);
const AGREE_VALUES = new Set(['--choice', QUOTE, ANSWER]);
const CORRECT_VALUES = new Set(['--choice', QUOTE, '--question', '--corrects']);
const CORRECT_RUN_VALUES = new Set(['--choice', QUOTE, '--run']);
const CONFIRM_RUN_VALUES = new Set([QUOTE, '--run']);
const LESSON_VALUES = new Set(['--home', '--reason', '--path']);
const USAGE: ParsedDecision = { kind: 'usage' };
const NO_QUOTE: ParsedDecision = { kind: 'no-quote' };

// The arguments after the project root: a word and its own arguments.
//   decide --question <text> --choice <text> --quote <text>
//   agree --choice <text> --quote <text>
//   agree --choice <text> --answer <label>
//   correct --choice <text> --quote <text> [--question <text>] [--corrects <id>]
//   correct <n> --choice <text> --quote <text> [--run <run directory name>]
//   confirm <n> --quote <text> [--run <run directory name>]
//   lesson <id> --home <home> --reason <text> [--path <path>]
//   sorting
// Each option at most once, in any order, and every text not blank.
export function parseDecisionArgs(args: readonly string[]): ParsedDecision {
  const [word, ...rest] = args;
  const [first, ...afterFirst] = rest;
  const row = first === undefined ? undefined : parseRow(first);

  switch (word) {
    case 'decide':
      return parseDecide(rest);
    case 'agree':
      return parseAgree(rest);
    case 'correct':
      return row === undefined ? parseCorrect(rest) : parseCorrectRun(row, afterFirst);
    case 'confirm':
      return row === undefined ? USAGE : parseConfirmRun(row, afterFirst);
    case 'sorting':
      return rest.length === 0 ? { kind: 'request', request: { kind: 'sorting' } } : USAGE;
    case 'lesson':
      return isRowId(first) ? parseLesson(first, afterFirst) : USAGE;
    case undefined:
    default:
      return USAGE;
  }
}

function parseDecide(args: readonly string[]): ParsedDecision {
  const values = readOptions(args, DECIDE_VALUES);
  const question = values?.get('--question');
  const choice = values?.get('--choice');
  const quote = values?.get(QUOTE);

  if (values === undefined || question === undefined || choice === undefined) {
    return USAGE;
  }

  return quote === undefined
    ? NO_QUOTE
    : { kind: 'request', request: { kind: 'decide', question, choice, quote } };
}

function parseAgree(args: readonly string[]): ParsedDecision {
  const values = readOptions(args, AGREE_VALUES);
  const choice = values?.get('--choice');
  const quote = values?.get(QUOTE);
  const answer = values?.get(ANSWER);

  if (
    values === undefined || choice === undefined
    || (quote !== undefined && answer !== undefined)
  ) {
    return USAGE;
  }

  if (answer !== undefined) {
    return { kind: 'request', request: { kind: 'agree-box', choice, answer } };
  }

  return quote === undefined
    ? NO_QUOTE
    : { kind: 'request', request: { kind: 'agree', choice, quote } };
}

function parseCorrect(args: readonly string[]): ParsedDecision {
  const values = readOptions(args, CORRECT_VALUES);
  const choice = values?.get('--choice');
  const quote = values?.get(QUOTE);
  const question = values?.get('--question');
  const corrects = values?.get('--corrects');

  if (values === undefined || choice === undefined) {
    return USAGE;
  }

  return quote === undefined ? NO_QUOTE : {
    kind: 'request',
    request: {
      kind: 'correct',
      choice,
      quote,
      ...(question === undefined ? {} : { question }),
      ...(corrects === undefined ? {} : { corrects }),
    },
  };
}

function parseCorrectRun(row: number, args: readonly string[]): ParsedDecision {
  const values = readOptions(args, CORRECT_RUN_VALUES);
  const choice = values?.get('--choice');
  const quote = values?.get(QUOTE);
  const run = values?.get('--run');

  if (values === undefined || choice === undefined) {
    return USAGE;
  }

  return quote === undefined ? NO_QUOTE : {
    kind: 'request',
    request: { kind: 'correct-run', row, choice, quote, ...(run === undefined ? {} : { run }) },
  };
}

function parseConfirmRun(row: number, args: readonly string[]): ParsedDecision {
  const values = readOptions(args, CONFIRM_RUN_VALUES);
  const quote = values?.get(QUOTE);
  const run = values?.get('--run');

  if (values === undefined) {
    return USAGE;
  }

  return quote === undefined ? NO_QUOTE : {
    kind: 'request',
    request: { kind: 'confirm-run', row, quote, ...(run === undefined ? {} : { run }) },
  };
}

// Whether the home's file exists, lies in its directory and the row teaches a
// lesson is the record's to check; the words alone are checked here.
function parseLesson(row: string, args: readonly string[]): ParsedDecision {
  const values = readOptions(args, LESSON_VALUES);
  const home = lessonHomes.find((known) => known === values?.get('--home'));
  const reason = values?.get('--reason');
  const path = values?.get('--path');

  return home === undefined || reason === undefined ? USAGE : {
    kind: 'request',
    request: { kind: 'lesson', row, home, reason, ...(path === undefined ? {} : { path }) },
  };
}

// The options by name, each followed by a value that is not blank; undefined
// for any other argument or an option given twice. A copy of the afk
// record's in afk/record/parse-record-args.ts without its flag, which no word
// here takes (P-6: the second use).
function readOptions(
  args: readonly string[],
  names: ReadonlySet<string>,
): ReadonlyMap<string, string> | undefined {
  const values = new Map<string, string>();

  for (let index = 0; index < args.length; index += 2) {
    const name = args[index] ?? '';
    const value = args[index + 1];

    if (!names.has(name) || values.has(name) || value === undefined || value.trim() === '') {
      return undefined;
    }

    values.set(name, value);
  }

  return values;
}

// An id is the record's to find; one that is blank or reads as an option is
// a word left out.
function isRowId(text: string | undefined): text is string {
  return text !== undefined && text.trim() !== '' && !text.startsWith('-');
}

function parseRow(text: string): number | undefined {
  const row = Number(text);

  return ROW_NUMBER.test(text) && Number.isSafeInteger(row) ? row : undefined;
}
