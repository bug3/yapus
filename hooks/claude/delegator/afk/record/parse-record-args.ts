import type {
  DecisionRow,
  DecisionSource,
  DecisionTerms,
  ProposalRow,
} from '../state/run-row-kinds.ts';

export type RecordRequest =
  | ({ readonly kind: 'decide' } & DecisionTerms & DecisionSource)
  | ({ readonly kind: 'propose' } & Omit<ProposalRow, 'n' | 'time' | 'kind'>)
  | { readonly kind: 'hold'; readonly item: string; readonly row: number }
  | { readonly kind: 'revise'; readonly reason: string }
  | { readonly kind: 'judge'; readonly item: string }
  | { readonly kind: 'search'; readonly groups: readonly string[] };

const SOURCES: readonly DecisionRow['source'][] = [
  'recommendation',
  'plan',
  'project',
  'precedent',
];
const ITEM_ID = /^F[1-9]\d*$/u;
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
const SCOPES: readonly ProposalRow['scope'][] = ['project', 'all'];
const PROPOSE_VALUES = new Set(['--rule', '--scope', '--reason', '--decisions']);
const REVISE_VALUES = new Set(['--reason']);

// The arguments after the session id: a word and its own arguments.
//   decide --subject <text> --choice <text> --reason <text> --way-back <text>
//     [--source recommendation|plan|project | --source precedent --precedents <id>,<id>]
//     [--question <row>] [--public-interface]
//   propose --rule <text> --scope project|all --reason <text> [--decisions <row>,<row>]
//   hold F<n> <row>
//   revise --reason <text>
//   judge F<n>
//   search <group> [<group> ...], each group of words one argument
// Each option at most once, in any order, and every text not empty; anything
// else is not a request.
export function parseRecordArgs(args: readonly string[]): RecordRequest | undefined {
  const [word, ...rest] = args;

  switch (word) {
    case 'decide':
      return parseDecide(rest);
    case 'propose':
      return parsePropose(rest);
    case 'hold':
      return parseHold(rest);
    case 'revise':
      return parseRevise(rest);
    case 'judge':
      return parseJudge(rest);
    case 'search':
      return parseSearch(rest);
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
  const source = SOURCES.find((known) => known === (values.get('--source') ?? SOURCES[0]));
  const precedentsText = values.get('--precedents');

  if (source === 'precedent') {
    const precedents = precedentsText === undefined ? undefined : parseList(precedentsText);

    return precedents === undefined ? undefined : { source, precedents };
  }

  return source === undefined || precedentsText !== undefined ? undefined : { source };
}

function parsePropose(args: readonly string[]): RecordRequest | undefined {
  const values = readOptions(args, PROPOSE_VALUES);
  const rule = values?.get('--rule');
  const reason = values?.get('--reason');
  const scope = SCOPES.find((known) => known === values?.get('--scope'));
  const decisionsText = values?.get('--decisions');
  const decisions = decisionsText === undefined ? undefined : parseRows(decisionsText);

  if (
    rule === undefined || reason === undefined || scope === undefined
    || (decisionsText !== undefined && decisions === undefined)
  ) {
    return undefined;
  }

  return {
    kind: 'propose',
    rule,
    scope,
    reason,
    ...(decisions === undefined ? {} : { decisions }),
  };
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

  return item !== undefined && ITEM_ID.test(item) && rest.length === 0
    ? { kind: 'judge', item }
    : undefined;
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

// The row numbers of a comma-separated list; undefined when a part is not a
// row number or a number is given twice.
function parseRows(text: string): readonly number[] | undefined {
  const rows = parseList(text)?.map(parseRow);

  return rows?.every((row) => row !== undefined) === true ? rows : undefined;
}

function parseRow(text: string): number | undefined {
  const row = Number(text);

  return ROW_NUMBER.test(text) && Number.isSafeInteger(row) ? row : undefined;
}
