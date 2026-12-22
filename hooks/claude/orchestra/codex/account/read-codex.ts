import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { getPrintableText } from '../../../../shared/format-message.ts';
import { getFirstLine } from '../../../../shared/get-first-line.ts';
import { getWithinLimit } from '../../../../shared/get-within-limit.ts';
import { isRecord } from '../../../../shared/is-record.ts';

export interface CodexState {
  readonly kind: 'ready' | 'blocked';
  readonly line: string;
}

type Fields = Readonly<Record<string, unknown>>;

const LIMIT_SECONDS = 5;
const WEEK_MINUTES = 10080;
const ARGS = ['app-server', '--stdio', '--disable', 'plugins', '--disable', 'hooks'] as const;
const CLIENT = { name: 'yapus', title: 'Yapus', version: '1.0.0' } as const;

// Reads the account and, for a ChatGPT sign-in, the weekly limit from the
// codex on env's PATH within five seconds. Never throws.
export async function readCodex(env: NodeJS.ProcessEnv): Promise<CodexState> {
  try {
    return await checkAccount(env);
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return blocked('Codex is not installed; install the Codex CLI and run codex login');
    }

    return unanswered(getFirstLine(error));
  }
}

async function checkAccount(env: NodeJS.ProcessEnv): Promise<CodexState> {
  const child = spawn('codex', ARGS, {
    env: { ...env, OPENAI_API_KEY: undefined, CODEX_API_KEY: undefined },
    stdio: ['pipe', 'pipe', 'ignore'],
  });
  const lines = createInterface({ input: child.stdout });
  const { promise, reject } = Promise.withResolvers<never>();

  child.on('error', reject);
  child.stdin.on('error', reject);
  lines.on('error', reject);

  function send(packet: Fields): void {
    child.stdin.write(`${ JSON.stringify(packet) }\n`);
  }

  async function read(): Promise<CodexState> {
    send({ id: 1, method: 'initialize', params: { clientInfo: CLIENT } });

    for await (const line of lines) {
      const packet: unknown = JSON.parse(line);

      if (!isRecord(packet) || packet.method !== undefined) {
        continue;
      }

      if (!isRecord(packet.result)) {
        const message = isRecord(packet.error) ? packet.error.message : undefined;

        return unanswered(typeof message === 'string' ? message : 'missing response');
      }

      switch (packet.id) {
        case 1:
          send({ method: 'initialized' });
          send({ id: 2, method: 'account/read', params: { refreshToken: false } });
          break;

        case 2: {
          const refusal = checkSignIn(packet.result);

          if (refusal !== undefined) {
            return refusal;
          }

          send({ id: 3, method: 'account/rateLimits/read', params: {} });
          break;
        }

        case 3:
          return describeLimit(packet.result);
      }
    }

    return unanswered('Codex app-server closed');
  }

  try {
    return await getWithinLimit(Promise.race([read(), promise]), LIMIT_SECONDS)
      ?? unanswered(`timed out after ${ String(LIMIT_SECONDS) } seconds`);
  } finally {
    lines.close();
    child.stdin.end();
    child.kill('SIGKILL');
  }
}

function checkSignIn({ account, requiresOpenaiAuth }: Fields): CodexState | undefined {
  if (account === null && typeof requiresOpenaiAuth === 'boolean') {
    return requiresOpenaiAuth
      ? blocked('Codex is not signed in; run codex login')
      : otherAccount('custom-provider');
  }

  const type = isRecord(account) ? account.type : undefined;

  if (type === 'chatgpt') {
    return undefined;
  }

  if (typeof type !== 'string' || type === '') {
    return unanswered('missing account kind');
  }

  return otherAccount(type);
}

function otherAccount(type: string): CodexState {
  return blocked(`Codex is signed in with ${ getPrintableText(type) }, which bills each call; `
    + 'the hybrid mode takes a ChatGPT sign-in: run codex login');
}

function describeLimit({ ordinaryUsageAllowed, rateLimits }: Fields): CodexState {
  const { primary, secondary } = isRecord(rateLimits) ? rateLimits : {};
  const weekly = [primary, secondary].find((window) =>
    isRecord(window) && window.windowDurationMins === WEEK_MINUTES) ?? primary;

  if (!isRecord(weekly) || typeof weekly.usedPercent !== 'number'
    || typeof weekly.resetsAt !== 'number') {
    return unanswered('missing weekly limit');
  }

  const reset = `${ new Date(weekly.resetsAt * 1000).toISOString().slice(0, 16) }Z`;

  if (ordinaryUsageAllowed === false || weekly.usedPercent >= 100
    || (isRecord(rateLimits) && typeof rateLimits.rateLimitReachedType === 'string')) {
    return blocked(`Codex's weekly limit is used up; it resets ${ reset }`);
  }

  return {
    kind: 'ready',
    line: `Codex is ready: ${ String(weekly.usedPercent) } percent of its weekly limit is used, `
      + `reset ${ reset }`,
  };
}

function unanswered(detail: string): CodexState {
  return blocked(`Codex did not answer: ${ getPrintableText(getFirstLine(detail)) }; `
    + 'run codex login status');
}

function blocked(line: string): CodexState {
  return { kind: 'blocked', line };
}
