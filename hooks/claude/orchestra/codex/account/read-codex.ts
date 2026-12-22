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
const SHORT_MINUTES = 300;
const MINUTE_MS = 60000;
const ARGS = ['app-server', '--stdio', '--disable', 'plugins', '--disable', 'hooks'] as const;
const CLIENT = { name: 'yapus', title: 'Yapus', version: '1.0.0' } as const;

// Reads the account and, for a ChatGPT sign-in, the usage limits from the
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
  const { primary, secondary, rateLimitReachedType } = isRecord(rateLimits) ? rateLimits : {};
  const windows = [primary, secondary].filter(isRecord);
  const full = windows.filter((window) => typeof window.usedPercent === 'number'
    && window.usedPercent >= 100);
  const weekly = windows.find((window) => window.windowDurationMins === WEEK_MINUTES) ?? primary;
  const limit = full.toSorted((a, b) => Number(b.resetsAt) - Number(a.resetsAt))[0] ?? weekly;

  if (!isRecord(limit) || typeof limit.usedPercent !== 'number'
    || typeof limit.resetsAt !== 'number') {
    return unanswered('missing weekly limit');
  }

  const name = limit.windowDurationMins === SHORT_MINUTES ? '5-hour' : 'weekly';
  const reset = formatReset(limit.resetsAt);

  if (full.length > 0) {
    return blocked(`Codex's ${ name } limit is used up; it resets ${ reset }`);
  }

  if (ordinaryUsageAllowed === false || typeof rateLimitReachedType === 'string') {
    const next = Math.min(...windows.map((window) => window.resetsAt)
      .filter((resetsAt) => typeof resetsAt === 'number'));

    return blocked('Codex refuses calls now, though no window it reports is at 100 percent; '
      + `the next one resets ${ formatReset(next) }`);
  }

  return {
    kind: 'ready',
    line: `Codex is ready: ${ String(limit.usedPercent) } percent of its ${ name } limit is used, `
      + `reset ${ reset }`,
  };
}

// The next whole minute: a call at the printed time finds the window open.
function formatReset(resetsAt: number): string {
  const time = Math.ceil(resetsAt * 1000 / MINUTE_MS) * MINUTE_MS;

  return `${ new Date(time).toISOString().slice(0, 16) }Z`;
}

function unanswered(detail: string): CodexState {
  return blocked(`Codex did not answer: ${ getPrintableText(getFirstLine(detail)) }; `
    + 'run codex login status');
}

function blocked(line: string): CodexState {
  return { kind: 'blocked', line };
}
