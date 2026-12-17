import { once } from 'node:events';
import { createServer, type ServerResponse } from 'node:http';
import { isRecord } from '../../../../hooks/shared/is-record.ts';
import { RULE } from '../install-probe.ts';

export interface Request {
  readonly rule: boolean;
  readonly principles: boolean;
  readonly orchestra: boolean;
  readonly read: boolean;
  readonly matched?: readonly string[];
}

export interface Tool {
  readonly name: string;
  readonly input: Readonly<Record<string, string>>;
}

interface Provider {
  readonly requests: Request[];
  readonly address: string;
  readonly close: () => void;
}

export async function messages(
  steps: readonly Tool[],
  markers?: readonly string[],
  beforeFinish?: () => Promise<void>,
): Promise<Provider> {
  const requests: Request[] = [];
  const server = createServer((input, response) => {
    const chunks: Buffer[] = [];

    input.on('data', (chunk: Buffer) => chunks.push(chunk));
    input.on('end', () => {
      if (input.url?.startsWith('/v1/messages') !== true || input.url.includes('count_tokens')) {
        response.writeHead(200).end('{"input_tokens":100}');

        return;
      }

      const body: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));

      if (!isRecord(body) || body.model !== 'claude-fixture') {
        response.writeHead(400).end();

        return;
      }

      const prompt = JSON.stringify(body.messages);
      const combined = prompt + JSON.stringify(body.system);
      const isUser = prompt.includes('fixture-task');
      const step = isUser ? steps[requests.length] : undefined;

      if (isUser) {
        requests.push({
          ...markers === undefined ? {} : { matched: markers.filter((key) =>
            combined.includes(key)) },
          rule: combined.includes(RULE), principles: combined.includes('## P-1.'),
          orchestra: combined.includes('## ORCH-1.'), read: prompt.includes('return words;'),
        });
      }

      if (isUser && step === undefined && beforeFinish !== undefined) {
        void finish(response, requests.length, beforeFinish);

        return;
      }

      respond(response, requests.length, step);
    });
  });

  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();

  if (address === null || typeof address === 'string') {
    throw new Error('No local Messages provider');
  }

  return {
    requests, address: `http://127.0.0.1:${ String(address.port) }`,
    close() {
      server.close();
      server.closeAllConnections();
    },
  };
}

async function finish(
  response: ServerResponse,
  index: number,
  beforeFinish: () => Promise<void>,
): Promise<void> {
  try {
    await beforeFinish();
  } catch (error) {
    response.destroy(error instanceof Error ? error : new Error(String(error)));

    return;
  }

  respond(response, index);
}

function respond(response: ServerResponse, index: number, step?: Tool): void {
  const id = String(index);
  const usage = {
    input_tokens: 100, output_tokens: 10, cache_creation_input_tokens: 0,
    cache_read_input_tokens: 0,
  };
  const message = { id: `msg_${ id }`, type: 'message', role: 'assistant',
    model: 'claude-fixture', content: [], usage };
  const block = step === undefined ? { type: 'text', text: '' }
    : { type: 'tool_use', id: `toolu_${ id }`, name: step.name, input: {} };
  const delta = step === undefined ? { type: 'text_delta', text: 'fixture-done' }
    : { type: 'input_json_delta', partial_json: JSON.stringify(step.input) };
  const events = [
    { type: 'message_start', message },
    { type: 'content_block_start', index: 0, content_block: block },
    { type: 'content_block_delta', index: 0, delta },
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason: step === undefined ? 'end_turn' : 'tool_use' },
      usage },
    { type: 'message_stop' },
  ];

  response.setHeader('Content-Type', 'text/event-stream');
  response.end(events.map((event) =>
    `event: ${ event.type }\ndata: ${ JSON.stringify(event) }\n\n`).join(''));
}
