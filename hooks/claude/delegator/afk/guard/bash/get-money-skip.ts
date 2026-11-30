import type { RunState } from '../../state/read-run-state.ts';
import { guardReasons } from './guard-reasons.ts';
import { readSubcommand, type Command } from './read-command.ts';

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

function startsSession(command: Command): boolean {
  const subcommand = readSubcommand(command, [])?.name ?? '';

  if (command.args.some(({ text }) => PRINT_OPTIONS.includes(text))) {
    return true;
  }

  return !SESSIONLESS_SUBCOMMANDS.includes(subcommand)
    && !command.args.some(({ text }) => SESSIONLESS_OPTIONS.includes(text));
}
