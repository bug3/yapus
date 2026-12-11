import type { Word } from '../../../../gates/gh/shell/split-commands.ts';
import type { RunState } from '../../state/read-run-state.ts';
import { guardReasons } from './guard-reasons.ts';
import { GIT_VALUED_OPTIONS, readCommand, readSubcommand, type Command } from './read-command.ts';

const { money } = guardReasons;

const CLAUDE = 'claude';
// The login claude auth status printed on a claude.ai subscription; every
// other value is billed.
const SUBSCRIPTION = { authMethod: 'claude.ai', apiProvider: 'firstParty' } as const;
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
function isKeyOption({ text }: Word): boolean {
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
