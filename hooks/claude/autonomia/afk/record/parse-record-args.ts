import {
  type AskRow,
  askSources,
  type DecisionSource,
  type DecisionTerms,
  decisionSources,
  type DirectionRow,
} from '../state/run-row-kinds.ts';
import { judgeIds } from './judge/judge-ids.ts';

export type RecordRequest =
  | ({ readonly kind: 'decide' } & DecisionTerms & DecisionSource)
  | { readonly kind: 'hold'; readonly item: string; readonly row: number }
  | { readonly kind: 'revise'; readonly reason: string }
  | { readonly kind: 'judge'; readonly item: string }
  | ({ readonly kind: 'ask' } & Omit<AskRow, 'n' | 'time' | 'kind'>)
  | { readonly kind: 'search'; readonly groups: readonly string[] }
  | { readonly kind: 'limit' }
  | ({ readonly kind: 'direction'; readonly spent: string }
    & Omit<DirectionRow, 'n' | 'time' | 'kind' | 'spent'>);

// The source of a decide that names none.
const DEFAULT_SOURCE = 'recommendation';
const ITEM_ID = judgeIds.item;
const ROW_NUMBER = /^[1-9]\d*$/u;
const LIST_SEPARATOR = ',';
const PUBLIC_INTERFACE = '--public-interface';
const DECIDE_VALUES = new Set([
  '--source',
  '--precedents',
  '--question',
  '--subject',
  '--choice',
  '--reason',
  '--way-back',
]);
const REVISE_VALUES = new Set(['--reason']);
const ASK_VALUES = new Set(['--question', '--reason', '--source']);
const DIRECTION_VALUES = new Set(['--stand', '--spent', '--drift', '--next', '--previous']);

// The arguments after the session id: a word and its own arguments.
//   decide --subject <text> --choice <text> --reason <text> --way-back <text>
//     [--source recommendation|agreement|plan|project | --source precedent --precedents <id>,<id>]
//     [--question <row>] [--public-interface]
//   hold F<n> <row>
//   revise --reason <text>
//   judge F<n>|R<n>
//   ask F<n> [F<n> ...] --question <text> --reason <text> [--source agreement|plan]
//   search <group> [<group> ...], each group of words one argument
//   limit
//   direction --stand <text> --spent <text> --drift <text> --next <text>
//     [--previous <text>]
// Each option at most once, in any order, and every text not empty; anything
// else is not a request.
export function parseRecordArgs(args: readonly string[]): RecordRequest | undefined {
  const [word, ...rest] = args;

  switch (word) {
    case 'decide':
      return parseDecide(rest);
    case 'hold':
      return parseHold(rest);
    case 'revise':
      return parseRevise(rest);
    case 'judge':
      return parseJudge(rest);
    case 'ask':
      return parseAsk(rest);
    case 'search':
      return parseSearch(rest);
    case 'limit':
      return rest.length === 0 ? { kind: 'limit' } : undefined;
    case 'direction':
      return parseDirection(rest);
    case undefined:
    default:
      return undefined;
  }
}

function parseDecide(args: readonly string[]): RecordRequest | undefined {
  const values = readOptions(args, DECIDE_VALUES, PUBLIC_INTERFACE);
  const subject = values?.get('--subject');
  const choice = values?.get('--choice');
  const reason = values?.get('--reason');
  const wayBack = values?.get('--way-back');
  const questionText = values?.get('--question');
  const source = values === undefined ? undefined : readSource(values);
  const question = questionText === undefined ? undefined : parseRow(questionText);

  if (
    values === undefined || subject === undefined || choice === undefined
    || reason === undefined || wayBack === undefined || source === undefined
    || (questionText !== undefined && question === undefined)
  ) {
    return undefined;
  }

  return {
    kind: 'decide',
    ...source,
    ...(question === undefined ? {} : { question }),
    subject,
    choice,
    reason,
    wayBack,
    publicInterface: values.has(PUBLIC_INTERFACE),
  };
}

// The source, recommendation when none is given. Only precedent takes the ids
// of --precedents, and it needs them.
function readSource(values: ReadonlyMap<string, string>): DecisionSource | undefined {
  const source = decisionSources
    .find((known) => known === (values.get('--source') ?? DEFAULT_SOURCE));
  const precedentsText = values.get('--precedents');

  if (source === 'precedent') {
    const precedents = precedentsText === undefined ? undefined : parseList(precedentsText);

    return precedents === undefined ? undefined : { source, precedents };
  }

  return source === undefined || precedentsText !== undefined ? undefined : { source };
}

function parseHold(args: readonly string[]): RecordRequest | undefined {
  const [item, row, ...rest] = args;
  const rowNumber = row === undefined ? undefined : parseRow(row);

  return item !== undefined && ITEM_ID.test(item) && rowNumber !== undefined && rest.length === 0
    ? { kind: 'hold', item, row: rowNumber }
    : undefined;
}

function parseRevise(args: readonly string[]): RecordRequest | undefined {
  const reason = readOptions(args, REVISE_VALUES)?.get('--reason');

  return reason === undefined ? undefined : { kind: 'revise', reason };
}

function parseJudge(args: readonly string[]): RecordRequest | undefined {
  const [item, ...rest] = args;

  const isJudged = item !== undefined && (ITEM_ID.test(item) || judgeIds.list.test(item));

  return isJudged && rest.length === 0
    ? { kind: 'judge', item }
    : undefined;
}

// The items first, each once, then the options.
function parseAsk(args: readonly string[]): RecordRequest | undefined {
  const firstOption = args.findIndex((arg) => !ITEM_ID.test(arg));
  const itemsEnd = firstOption === -1 ? args.length : firstOption;
  const items = args.slice(0, itemsEnd);
  const values = readOptions(args.slice(itemsEnd), ASK_VALUES);
  const question = values?.get('--question');
  const reason = values?.get('--reason');
  const sourceText = values?.get('--source');
  const source = askSources.find((known) => known === sourceText);

  if (
    items.length === 0 || new Set(items).size !== items.length
    || question === undefined || reason === undefined
    || (sourceText !== undefined && source === undefined)
  ) {
    return undefined;
  }

  return { kind: 'ask', items, question, reason, ...(source === undefined ? {} : { source }) };
}

function parseDirection(args: readonly string[]): RecordRequest | undefined {
  const values = readOptions(args, DIRECTION_VALUES);
  const stand = values?.get('--stand');
  const spent = values?.get('--spent');
  const drift = values?.get('--drift');
  const next = values?.get('--next');
  const previous = values?.get('--previous');

  if (
    stand === undefined || spent === undefined || drift === undefined || next === undefined
  ) {
    return undefined;
  }

  const row = { kind: 'direction', stand, spent, drift, next } as const;

  return previous === undefined ? row : { ...row, previous };
}

function parseSearch(groups: readonly string[]): RecordRequest | undefined {
  return groups.length > 0 && groups.every((group) => group !== '')
    ? { kind: 'search', groups }
    : undefined;
}

// The options by name, each followed by a value that is not empty, and the
// flag with an empty value when given; undefined for any other argument or
// an option given twice.
function readOptions(
  args: readonly string[],
  names: ReadonlySet<string>,
  flag?: string,
): ReadonlyMap<string, string> | undefined {
  const values = new Map<string, string>();

  let index = 0;

  while (index < args.length) {
    const name = args[index] ?? '';
    const isFlag = name === flag;
    const value = isFlag ? '' : args[index + 1];

    const isValue = isFlag || (names.has(name) && value !== '');

    if (values.has(name) || value === undefined || !isValue) {
      return undefined;
    }

    values.set(name, value);
    index += isFlag ? 1 : 2;
  }

  return values;
}

// The parts of a comma-separated list, each trimmed; undefined when a part is
// empty or given twice.
function parseList(text: string): readonly string[] | undefined {
  const parts = text.split(LIST_SEPARATOR).map((part) => part.trim());

  return parts.every((part) => part !== '') && new Set(parts).size === parts.length
    ? parts
    : undefined;
}

function parseRow(text: string): number | undefined {
  const row = Number(text);

  return ROW_NUMBER.test(text) && Number.isSafeInteger(row) ? row : undefined;
}
