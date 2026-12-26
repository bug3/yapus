import { spawn } from 'node:child_process';
import { isRecord } from '../../shared/is-record.ts';
import { readLines } from './read-lines.ts';

type Fields = Readonly<Record<string, unknown>>;

interface Connection {
  readonly cli: string;
  readonly env: NodeJS.ProcessEnv;
  readonly cwd: string;
  readonly args?: readonly string[];
  readonly signal?: AbortSignal;
  // Lets this connection use the app-server's experimental fields; off when absent.
  readonly isExperimental?: boolean;
}

export interface Server {
  readonly call: (method: string, params: Fields) => Promise<Fields>;
  readonly close: () => void;
  readonly stopped: Promise<void>;
}

interface Pending {
  readonly resolve: (reply: Fields) => void;
  readonly reject: (cause: Error) => void;
}

const TIMEOUT = 15000;

export async function openServer(
  connection: Connection,
  notify?: (method: string, params: Fields) => void,
): Promise<Server> {
  const { cwd, env, cli } = connection;
  const child = spawn(cli, ['app-server', '--stdio', ...connection.args ?? []], {
    cwd, env, stdio: ['pipe', 'pipe', 'ignore'],
  });
  const pending = new Map<number, Pending>();
  const stopped = new Promise<void>((resolve) => child.once('close', () => {
    fail(new Error('Codex app-server closed'));
    resolve();
  }));
  let serial = 0;
  let isClosed = false;

  function fail(error: Error): void {
    isClosed = true;

    for (const { reject } of pending.values()) {
      reject(error);
    }

    pending.clear();
  }

  function close(): void {
    fail(new Error('Codex app-server stopped'));
    child.stdin.end();

    if (child.exitCode === null) {
      const timer = setTimeout(() => child.kill('SIGKILL'), 1500);

      timer.unref();
      child.once('close', () => {
        clearTimeout(timer);
      });
    }
  }

  function send(message: Fields): void {
    child.stdin.write(`${ JSON.stringify(message) }\n`);
  }

  function receive(line: string): void {
    const packet: unknown = JSON.parse(line);

    if (!isRecord(packet)) {
      throw new Error('Malformed app-server message');
    }

    if (typeof packet.method === 'string') {
      if (packet.id !== undefined) {
        // An unexpected interactive request must never grant more permissions.
        send({ id: packet.id, error: { code: -32601, message: 'Unsupported request' } });
      } else if (isRecord(packet.params)) {
        notify?.(packet.method, packet.params);
      }

      return;
    }

    const request = typeof packet.id === 'number' ? pending.get(packet.id) : undefined;

    if (isRecord(packet.result)) {
      request?.resolve(packet.result);
    } else {
      const error = isRecord(packet.error) ? packet.error.message : undefined;

      request?.reject(new Error(typeof error === 'string' ? error : 'Missing response'));
    }
  }

  async function call(method: string, params: Fields): Promise<Fields> {
    if (isClosed) {
      throw new Error('Codex app-server unavailable');
    }

    // Cancellation must still be able to interrupt an already running turn.
    const signal = method === 'turn/interrupt' ? undefined : connection.signal;

    signal?.throwIfAborted();
    const id = ++serial;
    const abort = () => pending.get(id)?.reject(new Error('Codex request cancelled'));
    const timer = setTimeout(() => {
      pending.get(id)?.reject(new Error(`Timed out awaiting ${ method }`));
    }, TIMEOUT);

    try {
      return await new Promise<Fields>((resolve, reject) => {
        pending.set(id, { resolve, reject });
        signal?.addEventListener('abort', abort, { once: true });
        send({ method, id, params });
      });
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      pending.delete(id);
    }
  }

  child.on('error', fail);
  child.stdin.on('error', fail);
  child.stdout.on('error', fail);
  readLines(child.stdout, (line) => {
    if (isClosed) {
      return;
    }

    try {
      receive(line);
    } catch {
      fail(new Error('Invalid Codex app-server reply'));
      close();
    }
  });

  try {
    await call('initialize', {
      clientInfo: { name: 'yapus', title: 'Yapus', version: '1.0.0' },
      ...connection.isExperimental === true ? { capabilities: { experimentalApi: true } } : {},
    });
    send({ method: 'initialized' });

    return { call, close, stopped };
  } catch (error) {
    close();

    throw error;
  }
}
