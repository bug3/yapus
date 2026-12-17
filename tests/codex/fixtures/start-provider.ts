import { once } from 'node:events';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { join } from 'node:path';
import { isRecord } from '../../../hooks/shared/is-record.ts';
import { type Lab, PATCH } from './make-lab.ts';

export type Step = Output | { readonly batch: readonly Output[] };

type Output = 'read' | 'write' | 'patch' | 'finish' | 'spawn' | 'probe'
  | { readonly name: string; readonly namespace?: string;
    readonly args: Readonly<Record<string, unknown>> }
  | { readonly text: string } | { readonly patch: string };

export interface Probe {
  readonly messages: string[];
  readonly edited: boolean[];
  readonly tools: string[];
}

export type Script = readonly Step[] | ((probe: Probe, thread: string) => Step);

const STEPS = {
  read: { name: 'exec_command', args: { cmd: 'cat src/words.ts' } },
  write: { name: 'exec_command', args: { cmd: 'printf test > unexpected' } },
  spawn: { namespace: 'multi_agent_v1', name: 'spawn_agent',
    args: { message: 'fixture-child', fork_turns: 'none' } },
  probe: { namespace: 'mcp__labtool', name: 'probe', args: {} },
} as const;

// The installed commands write the client's Yapus store, which lies outside the
// workspace; only a scenario whose writes must pass names it a writable root.
const STORES = {
  writable: grantStore,
  // Without it the store is writable whenever the lab itself lies under /tmp.
  refused: () => '[sandbox_workspace_write]\nexclude_slash_tmp = true\n',
} as const;

export type Store = keyof typeof STORES;

export async function startProvider(lab: Lab, script: Script, store?: Store): Promise<Probe & {
  readonly close: () => void;
}> {
  const probe: Probe = { messages: [], edited: [], tools: [] };
  const server = createServer((req, res) => {
    const bytes: Buffer[] = [];

    req.on('data', (chunk: Buffer) => bytes.push(chunk));
    req.on('end', () => {
      const request = readRequest(req, Buffer.concat(bytes));

      if (request === undefined) {
        res.writeHead(400).end();

        return;
      }

      probe.tools.push(JSON.stringify(request.tools));
      probe.messages.push(JSON.stringify(request.input));
      probe.edited.push(readFileSync(join(lab.cwd, 'src/words.ts'), 'utf8').includes('readonly'));

      const turn = probe.messages.length;
      const step = typeof script === 'function'
        ? script(probe, String(req.headers['thread-id'] ?? '')) : script[turn - 1];

      reply(res, turn, turn < 30 ? step ?? 'finish' : 'finish');
    });
  });

  server.listen(0, '127.0.0.1');
  await once(server, 'listening');

  const address = server.address();

  if (typeof address !== 'object' || address === null) {
    throw new Error('Missing loopback port');
  }

  copyFileSync(join(import.meta.dirname, 'models.json'), join(lab.codex, 'models.json'));
  writeFileSync(join(lab.codex, 'config.toml'), `model = "isolated"
model_provider = "lab"
model_catalog_json = "${ lab.codex }/models.json"
approval_policy = "never"
check_for_update_on_startup = false
[model_providers.lab]
name = "Local"
base_url = "http://127.0.0.1:${ String(address.port) }/v1"
wire_api = "responses"
request_max_retries = 0
stream_max_retries = 0
[features]
mcp_lazy_stdio_startup = false
remote_plugin = false
[analytics]
enabled = false
${ store === undefined ? '' : STORES[store](lab) }`);

  return { ...probe, close() {
    server.close();
    server.closeAllConnections();
  } };
}

function grantStore(lab: Lab): string {
  const directory = join(lab.root, 'home/.yapus');

  mkdirSync(directory, { recursive: true, mode: 0o700 });

  return `[sandbox_workspace_write]\nwritable_roots = [${ JSON.stringify(directory) }]\n`;
}

function readRequest(req: IncomingMessage, bytes: Buffer): Record<string, unknown> | undefined {
  if (req.url !== '/v1/responses') {
    return undefined;
  }

  const request: unknown = JSON.parse(bytes.toString('utf8'));

  return isRecord(request) && request.model === 'isolated' ? request : undefined;
}

function reply(res: ServerResponse, turn: number, step: Step): void {
  const id = `fixture_${ String(turn) }`;
  const response = { id, status: 'completed', usage: {
    input_tokens: 100, output_tokens: 10, total_tokens: 110,
  } };
  const outputs = typeof step === 'object' && 'batch' in step ? step.batch : [step];
  const events = [
    { type: 'response.created', response: { id, status: 'in_progress' } },
    ...outputs.map((part, index) => ({
      type: 'response.output_item.done', output_index: index,
      item: getOutput(part, index === 0 ? id : `${ id }_${ String(index) }`),
    })),
    { type: 'response.completed', response },
  ];

  res.setHeader('Content-Type', 'text/event-stream');
  res.end(events.map((event) => `event: ${ event.type }\ndata: ${ JSON.stringify(event) }\n\n`)
    .join(''));
}

function getOutput(step: Output, id: string): Record<string, unknown> {
  const call = { id, call_id: `call_${ id }`, status: 'completed' };

  if (step === 'patch' || (typeof step === 'object' && 'patch' in step)) {
    const input = step === 'patch' ? PATCH : step.patch;

    return { ...call, type: 'custom_tool_call', name: 'apply_patch', input };
  }

  if (step === 'finish' || (typeof step === 'object' && 'text' in step)) {
    const text = step === 'finish' ? 'fixture-done' : step.text;

    return { id, type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] };
  }

  const action = typeof step === 'object' ? step : STEPS[step];
  const { name, args } = action;

  const namespace = 'namespace' in action ? action.namespace : undefined;

  return { ...call, type: 'function_call', namespace, name, arguments: JSON.stringify(args) };
}
