import { getFirstLine } from '../../../shared/get-first-line.ts';
import { isRecord } from '../../../shared/is-record.ts';
import type { Fields } from '../../../shared/files/read-record.ts';
import { readLines } from '../../transport/read-lines.ts';
import { dispatch, type Jobs } from '../jobs/dispatch.ts';
import { invocation } from '../register.ts';
import { getTools } from './get-tools.ts';

const PARSE_ERROR = -32700;
const INVALID_REQUEST = -32600;

export async function serve(env: NodeJS.ProcessEnv): Promise<void> {
  const jobs: Jobs = new Map();
  const done = Promise.withResolvers<undefined>();
  const stop = () => {
    process.stdin.pause();
    done.resolve(undefined);
  };

  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
  readLines(process.stdin, (line) => {
    if (line.trim() !== '') {
      take(line, jobs, env);
    }
  });
  process.stdin.once('end', stop);
  process.stdin.once('close', stop);
  process.stdin.once('error', done.reject);

  try {
    await done.promise;
  } finally {
    // Keep the one-shot signal handlers while cancelled jobs close their child processes.
    process.stdin.off('end', stop);
    process.stdin.off('close', stop);
    process.stdin.off('error', done.reject);

    for (const controller of jobs.values()) {
      controller.abort();
    }
  }
}

function take(line: string, jobs: Jobs, env: NodeJS.ProcessEnv): void {
  let message: unknown;

  try {
    message = JSON.parse(line);
  } catch {
    const error = { code: PARSE_ERROR, message: 'Parse error' };
    // eslint-disable-next-line no-restricted-syntax -- JSON-RPC answers an unread id with null.
    const reply = { jsonrpc: '2.0', id: null, error };

    process.stdout.write(`${ JSON.stringify(reply) }\n`);

    return;
  }

  if (!isRecord(message)) {
    const error = { code: INVALID_REQUEST, message: 'Invalid Request' };
    // eslint-disable-next-line no-restricted-syntax -- JSON-RPC answers an unread id with null.
    const reply = { jsonrpc: '2.0', id: null, error };

    process.stdout.write(`${ JSON.stringify(reply) }\n`);
  } else if (message.id !== undefined) {
    void respond(message, jobs, env);
  }
}

async function respond(message: Fields, jobs: Jobs, env: NodeJS.ProcessEnv): Promise<void> {
  const { id, method, params } = message;
  const reply: Record<string, unknown> = { jsonrpc: '2.0', id };

  if (method === 'initialize') {
    reply.result = {
      protocolVersion: '2025-06-18', capabilities: { tools: {} },
      serverInfo: { name: 'yapus_orchestra', version: '1.0.0' },
    };
  } else if (method === 'ping') {
    reply.result = {};
  } else if (method === 'tools/list') {
    reply.result = { tools: getTools() };
  } else if (method === 'tools/call' && isRecord(params)) {
    try {
      const outcome = await dispatch(invocation(params, env), jobs);

      reply.result = { content: [{ type: 'text', text: JSON.stringify(outcome) }] };
    } catch (error) {
      reply.result = { isError: true, content: [{ type: 'text', text: getFirstLine(error) }] };
    }
  } else {
    reply.error = { code: -32601, message: 'Unknown method' };
  }

  process.stdout.write(`${ JSON.stringify(reply) }\n`);
}
