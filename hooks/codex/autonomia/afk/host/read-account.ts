import { isRecord } from '../../../../shared/is-record.ts';
import { openServer } from '../../../transport/open-server.ts';

// The kind of account a Codex session bills: the account's type, such as
// chatgpt, apiKey, amazonBedrock or gcp; signed-out when Codex's provider
// needs an OpenAI sign-in and has none; custom-provider when the provider
// needs none, as a provider of the person's own does.
export type Account = string;

const SIGNED_OUT = 'signed-out';
const CUSTOM_PROVIDER = 'custom-provider';
// Codex keeps the server from loading a plugin or a hook, so the read starts
// no hook of its own.
const ARGS = ['--disable', 'plugins', '--disable', 'hooks'];

// The account of the Codex home env names, read by account/read without a
// token refresh from the codex on env's PATH, within openServer's limit of a
// call. Throws when the server cannot start or answer, or answers with no
// account kind.
export async function readAccount(cwd: string, env: NodeJS.ProcessEnv): Promise<Account> {
  const server = await openServer({ cwd, cli: 'codex', env, args: ARGS });

  try {
    return toAccount(await server.call('account/read', { refreshToken: false }));
  } finally {
    server.close();
    await server.stopped;
  }
}

function toAccount(reply: Readonly<Record<string, unknown>>): Account {
  const { account, requiresOpenaiAuth } = reply;

  if (isRecord(account) && typeof account.type === 'string' && account.type !== '') {
    return account.type;
  }

  if (account === null && typeof requiresOpenaiAuth === 'boolean') {
    return requiresOpenaiAuth ? SIGNED_OUT : CUSTOM_PROVIDER;
  }

  throw new Error('Codex answered account/read with no account kind');
}
