import type { Word } from '../../../../../shared/gh/shell/split-commands.ts';
import type { RunState } from '../../../../shared/afk/state/read-run-state.ts';
import { guardReasons } from './guard-reasons.ts';
import { GIT_VALUED_OPTIONS, readCommand, readSubcommand, type Command } from './read-command.ts';

const { money } = guardReasons;

const CLAUDE = 'claude';

// The login claude auth status printed on a claude.ai subscription; every
// other value is billed.
export const SUBSCRIPTION = { authMethod: 'claude.ai', apiProvider: 'firstParty' } as const;

// claude subcommands that start no session.
const SESSIONLESS_SUBCOMMANDS: readonly string[] = [
  'auth', 'setup-token', 'mcp', 'plugin', 'plugins', 'config', 'doctor', 'update', 'upgrade',
  'install', 'migrate-installer',
];
const SESSIONLESS_OPTIONS: readonly string[] = ['--version', '-v', '--help', '-h'];
const PRINT_OPTIONS: readonly string[] = ['-p', '--print'];
// A variable that holds an API key: `API_KEY` alone or after a prefix that
// ends in `_` (`ANTHROPIC_API_KEY`), in any case.
const KEY_NAME = /^(?:[A-Za-z0-9_]*_)?API_KEY$/iu;
// The name of an option that passes an API key, read with its hyphens,
// underscores and letter case set aside, so that `--api-key`, `--api_key`,
// `--apiKey`, `--with-api-key` and `--withApiKey` all read as one.
const OPTION_MARK = '--';
const OPTION_SEPARATORS = /[-_]/gu;
const KEY_OPTION_NAME = /^[a-z0-9]*apikey$/u;
const ASSIGNMENT_MARK = '=';
// A value as the shell text writes it after `=` or as the next word: quoted
// parts, a command substitution and unquoted characters, up to a space or a
// character that ends a word.
const VALUE = /(?:"[^"]*"|'[^']*'|\$\([^()]*\)|[^\s;&|()<>"'`])*/u;
// An assignment whose name starts the text or follows a character that
// cannot stand in a name, a quote, an operator and `=` among them, with its
// value read ahead and not taken, so that a key assignment inside the value
// of another (`--env=OPENAI_API_KEY=...`) is matched in its turn.
const ASSIGNMENT = new RegExp(`(?<![A-Za-z0-9_])([A-Za-z0-9_]+)=(?=(${ VALUE.source }))`, 'gu');
// An option word that starts the text or follows a space, an operator or a
// quote, then the `=` or the spaces before its value, with the value read
// ahead and not taken, so that a key option after another option is matched
// in its turn.
const OPTION = new RegExp(
  `(?<![^\\s;&|()"'\`])(--[A-Za-z0-9_-]+)(?:=|\\s+)(?=(${ VALUE.source }))`,
  'gu',
);
// A value that clears a key and so holds none to mask.
const EMPTY_VALUES: readonly string[] = ['', '""', '\'\''];
const MASK = '***';
const EXPORT = 'export';
const GIT = 'git';
// The programs that read an option word as a pattern to search for, not as
// an option of their own.
const SEARCHES: readonly string[] = ['grep', 'egrep', 'fgrep', 'rg', 'ag', 'ack'];
const GIT_SEARCHES: readonly string[] = ['grep', 'log'];
// The programs whose words hold a command the guard judges on its own, the
// command of xargs and the -exec of a find, so that a search they run keeps
// its exception.
const COMMAND_RUNNERS: readonly string[] = ['xargs', 'find'];

// Why a nested Claude session spends money, or undefined: in a run with
// nested sessions off, or on a login other than the subscription. A claude
// command with a subcommand that starts no session, or asking for its
// version or help, is none; one with -p is a session whatever its prompt.
export function getMoneySkip(
  command: Command,
  run: Pick<RunState, 'billing' | 'nestedSessions'>,
): string | undefined {
  if (command.name !== CLAUDE || !startsSession(command)) {
    return undefined;
  }

  if (!run.nestedSessions) {
    return money.nestedOff;
  }

  const isSubscription = run.billing.authMethod === SUBSCRIPTION.authMethod
    && run.billing.apiProvider === SUBSCRIPTION.apiProvider;

  return isSubscription ? undefined : money.billed;
}

// Why the words of one simple command spend money through an API key, or
// undefined: an assignment of a non-empty value to a key variable before the
// program or with no program, `env` assignments included; an export of one;
// or an API key option among the program's words, a search program's aside,
// and those of xargs and find, whose command is judged as a command of its own.
// A key name read as an operand (`grep -rn ANTHROPIC_API_KEY`), an empty
// value, which clears the key, and `env -u` name no key.
export function getApiKeySkip(words: readonly Word[]): string | undefined {
  const program = readCommand(words);
  const lead = program === undefined
    ? words
    : words.slice(0, words.length - program.args.length - 1);
  const isNamed = lead.some(isKeyAssignment)
    || (program !== undefined && (isKeyExport(program) || hasKeyOption(program)));

  return isNamed ? money.apiKey : undefined;
}

// The command text with `***` for the value of every assignment to a key
// name and of every API key option, after its `=` or as the next word. It
// reads the text, not the shell's parse, so it masks inside `bash -c` and in
// a search program's words too; an empty value stays, and a masked text
// masks to itself.
export function maskApiKeys(command: string): string {
  const assignmentsMasked = maskValues(command, ASSIGNMENT, (name) => KEY_NAME.test(name));

  return maskValues(assignmentsMasked, OPTION, (name) => isKeyOption({ text: name }));
}

// The text with `***` for each non-empty value that a match of the pattern
// reads ahead after a name that is a key's; a value that starts inside a
// value already masked is masked with it, and the next value after that one
// is masked on its own.
function maskValues(text: string, pattern: RegExp, isKey: (name: string) => boolean): string {
  const spans = [...text.matchAll(pattern)]
    .filter(({ 1: name = '', 2: value = '' }) => isKey(name) && !EMPTY_VALUES.includes(value))
    .map(({ index, 0: lead, 2: value = '' }) => {
      const start = index + lead.length;

      return { start, end: start + value.length };
    });
  const disjoint = spans.reduce<readonly { start: number; end: number }[]>(
    (kept, span) => (span.start < (kept.at(-1)?.end ?? 0) ? kept : [...kept, span]),
    [],
  );

  return disjoint.reduceRight(
    (masked, { start, end }) => `${ masked.slice(0, start) }${ MASK }${ masked.slice(end) }`,
    text,
  );
}

function startsSession(command: Command): boolean {
  const subcommand = readSubcommand(command, [])?.name ?? '';

  if (command.args.some(({ text }) => PRINT_OPTIONS.includes(text))) {
    return true;
  }

  return !SESSIONLESS_SUBCOMMANDS.includes(subcommand)
    && !command.args.some(({ text }) => SESSIONLESS_OPTIONS.includes(text));
}

function isKeyAssignment({ text }: Word): boolean {
  const mark = text.indexOf(ASSIGNMENT_MARK);

  return mark > 0 && mark < text.length - 1 && KEY_NAME.test(text.slice(0, mark));
}

function isKeyExport(program: Command): boolean {
  return program.name === EXPORT && program.args.some(isKeyAssignment);
}

function hasKeyOption(program: Command): boolean {
  return !isSearch(program) && !COMMAND_RUNNERS.includes(program.name)
    && program.args.some(isKeyOption);
}

// An option word, alone or with its value after `=`, whose name is an API
// key's.
function isKeyOption({ text }: Pick<Word, 'text'>): boolean {
  if (!text.startsWith(OPTION_MARK)) {
    return false;
  }

  const mark = text.indexOf(ASSIGNMENT_MARK);
  const name = mark === -1 ? text : text.slice(0, mark);

  return KEY_OPTION_NAME.test(name.replaceAll(OPTION_SEPARATORS, '').toLowerCase());
}

function isSearch(program: Command): boolean {
  const subcommand = program.name === GIT
    ? readSubcommand(program, GIT_VALUED_OPTIONS)?.name
    : undefined;

  return SEARCHES.includes(program.name) || GIT_SEARCHES.includes(subcommand ?? '');
}
