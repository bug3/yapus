// The hours a run lasts when the person gives no --hours.
export const DEFAULT_HOURS = 12;

// The command a typed /afk prompt opens with, bare or with the plugin's
// prefix, followed by white space or the end.
const COMMAND = /^\/(?:delegator:)?afk(?=\s|$)/u;
const FIRST_WORD = /^\s*(\S+)/u;
const OPTION_PREFIX = '--';
const HOURS_OPTION = '--hours';
const NO_NESTED_OPTION = '--no-nested';
const API_STEPS_OPTION = '--api-steps';
// Hours above 0 with at most two decimals, so --hours 0.25 is 15 minutes.
const HOURS = /^\d+(?:\.\d{1,2})?$/u;
const MAX_HOURS = 72;
// A count of steps in digits, 0 among them.
const STEPS = /^\d+$/u;
// The largest count a number holds exactly.
const MAX_STEPS = Number.MAX_SAFE_INTEGER;
// The words that end or undo a run instead of starting one.
const WORDS = ['off', 'undo'] as const;

export type Word = (typeof WORDS)[number];

export type Handover =
  | {
    readonly kind: 'start';
    readonly hours: number;
    readonly nestedSessions: boolean;
    // The commands naming an API key the run may let through, 0 when the
    // handover gives no --api-steps.
    readonly apiSteps: number;
    // The handover text after the options, absent when there is none.
    readonly text: string | undefined;
  }
  | { readonly kind: 'word'; readonly word: Word; readonly rest: string }
  | { readonly kind: 'failure'; readonly detail: string };

interface Options {
  readonly hours: number | undefined;
  readonly isNestedOff: boolean;
  readonly apiSteps: number | undefined;
}

interface ReadWord {
  readonly word: string;
  // The text after the word, its white space kept.
  readonly rest: string;
}

// The handover a typed prompt asks for, or undefined when the prompt is no
// /afk prompt. After the command: off or undo as the first word, or the
// options --hours <n>, --no-nested and --api-steps <n>, each at most once and in any order,
// then the handover text as typed. A word that starts with -- before the text
// is an option, so a mistyped one is refused instead of read as text.
export function parseHandover(prompt: string): Handover | undefined {
  const command = COMMAND.exec(prompt)?.[0];

  if (command === undefined) {
    return undefined;
  }

  const afterCommand = prompt.slice(command.length);
  const first = readWord(afterCommand);
  const word = WORDS.find((known) => known === first?.word);

  if (first !== undefined && word !== undefined) {
    return { kind: 'word', word, rest: first.rest.trim() };
  }

  return readOptions(afterCommand, { hours: undefined, isNestedOff: false, apiSteps: undefined });
}

function readOptions(text: string, options: Options): Handover {
  const next = readWord(text);

  if (next?.word.startsWith(OPTION_PREFIX) !== true) {
    const handoverText = text.trim();

    return {
      kind: 'start',
      hours: options.hours ?? DEFAULT_HOURS,
      nestedSessions: !options.isNestedOff,
      apiSteps: options.apiSteps ?? 0,
      text: handoverText === '' ? undefined : handoverText,
    };
  }

  switch (next.word) {
    case NO_NESTED_OPTION:
      return options.isNestedOff
        ? failTwice(NO_NESTED_OPTION)
        : readOptions(next.rest, { ...options, isNestedOff: true });
    case HOURS_OPTION:
      return options.hours === undefined ? readHours(next.rest, options) : failTwice(HOURS_OPTION);
    case API_STEPS_OPTION:
      return options.apiSteps === undefined
        ? readApiSteps(next.rest, options)
        : failTwice(API_STEPS_OPTION);
    default:
      return fail(`${ next.word } is not an option of /afk; give ${ HOURS_OPTION } <n>, `
        + `${ NO_NESTED_OPTION } or ${ API_STEPS_OPTION } <n> before the text`);
  }
}

function readHours(text: string, options: Options): Handover {
  const value = readWord(text);
  const hours = parseHours(value?.word);

  if (value === undefined || hours === undefined) {
    return fail(`${ HOURS_OPTION } takes hours above 0 and at most ${ String(MAX_HOURS) }, `
      + `with at most two decimals, such as ${ HOURS_OPTION } 3 or ${ HOURS_OPTION } 0.25; `
      + `got ${ value?.word ?? 'nothing' }`);
  }

  return readOptions(value.rest, { ...options, hours });
}

function parseHours(text: string | undefined): number | undefined {
  if (text === undefined || !HOURS.test(text)) {
    return undefined;
  }

  const hours = Number(text);

  return hours > 0 && hours <= MAX_HOURS ? hours : undefined;
}

function readApiSteps(text: string, options: Options): Handover {
  const value = readWord(text);
  const apiSteps = parseSteps(value?.word);

  if (value === undefined || apiSteps === undefined) {
    return fail(`${ API_STEPS_OPTION } takes a whole number of steps from 0 to `
      + `${ String(MAX_STEPS) }, such as ${ API_STEPS_OPTION } 2; `
      + `got ${ value?.word ?? 'nothing' }`);
  }

  return readOptions(value.rest, { ...options, apiSteps });
}

function parseSteps(text: string | undefined): number | undefined {
  if (text === undefined || !STEPS.test(text)) {
    return undefined;
  }

  const steps = Number(text);

  return steps <= MAX_STEPS ? steps : undefined;
}

function readWord(text: string): ReadWord | undefined {
  const [whole = '', word] = FIRST_WORD.exec(text) ?? [];

  return word === undefined ? undefined : { word, rest: text.slice(whole.length) };
}

function failTwice(option: string): Handover {
  return fail(`${ option } is given twice; give it once, before the text`);
}

function fail(detail: string): Handover {
  return { kind: 'failure', detail };
}
