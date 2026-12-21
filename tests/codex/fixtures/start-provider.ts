import { once } from 'node:events';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { join } from 'node:path';
import { isRecord } from '../../../hooks/shared/is-record.ts';
import { type Lab, PATCH } from './make-lab.ts';
import { nativeSteps, type Version } from './native-steps.ts';
import catalog from './models.json' with { type: 'json' };

export type Step = Output | { readonly batch: readonly Output[] };

type Output = 'read' | 'write' | 'patch' | 'finish' | 'spawn' | 'probe'
  | { readonly name: string; readonly namespace?: string;
    readonly args: Readonly<Record<string, unknown>> }
  | { readonly text: string } | { readonly patch: string }
  | { readonly search: string } | { readonly open: string };

export interface Probe {
  readonly messages: string[];
  readonly edited: boolean[];
  readonly tools: string[];
  readonly threads: string[];
  readonly models: string[];
  readonly efforts: (string | undefined)[];
}

export type Script = readonly Step[] | ((probe: Probe, thread: string) => Step);

const FIXTURE_CHILD = { task_name: 'fixture_child', message: 'fixture-child',
  fork_turns: 'none' } as const;

const STEPS = {
  read: { name: 'exec_command', args: { cmd: 'cat src/words.ts' } },
  write: { name: 'exec_command', args: { cmd: 'printf test > unexpected' } },
  spawn: nativeSteps.spawnCall('v1', FIXTURE_CHILD),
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

export interface ProviderOptions {
  readonly store?: Store;
  readonly version?: Version;
  // The first slug is the parent's model.
  readonly models?: readonly [string, ...string[]];
}

const EFFORTS = ['low', 'medium', 'high'] as const;

export type Effort = typeof EFFORTS[number];

const LEVELS: readonly Readonly<{ effort: Effort; description: string }>[] =
  EFFORTS.map((effort) => ({ effort, description: 'Lab' }));

// Under load the client can send a request before an MCP server has listed its tools,
// and a call of a tool the request does not hold fails. The lab holds such a step and
// answers with a call of a tool no client holds, which brings a new request, until one
// lists the tool or the limit passes.
const HOLD = { name: 'fixture_hold', args: {} } as const;
const HOLD_LIMIT = 20000;
const HOLD_PAUSE = 250;

interface Held {
  readonly step: Step;
  readonly index: number;
  readonly since: number;
}

export async function startProvider(lab: Lab, script: Script, options: ProviderOptions = {}):
Promise<Probe & {
  readonly close: () => void;
  readonly stalled: () => string | undefined;
}> {
  const { version = 'v1', models = ['isolated'], store } = options;
  const probe: Probe = {
    messages: [], edited: [], tools: [], threads: [], models: [], efforts: [],
  };
  const held = new Map<string, Held>();
  let stall: string | undefined;
  const server = createServer((req, res) => {
    const bytes: Buffer[] = [];

    req.on('data', (chunk: Buffer) => bytes.push(chunk));
    req.on('end', () => {
      const request = readRequest(req, Buffer.concat(bytes), models);

      if (request === undefined) {
        res.writeHead(400).end();

        return;
      }

      const thread = String(req.headers['thread-id'] ?? '');
      const hold = held.get(thread);
      const index = hold?.index ?? probe.messages.length;
      const words = readFileSync(join(lab.cwd, 'src/words.ts'), 'utf8');

      probe.tools[index] = JSON.stringify(request.tools);
      probe.messages[index] = JSON.stringify(request.input);
      probe.edited[index] = words.includes('readonly');
      probe.threads[index] = thread;
      probe.models[index] = request.model;
      probe.efforts[index] = isRecord(request.reasoning)
        && typeof request.reasoning.effort === 'string' ? request.reasoning.effort : undefined;

      const turn = index + 1;
      const step = hold?.step ?? withVersion(nextStep(script, probe, thread), version);
      const since = hold?.since ?? performance.now();
      const tool = findUnlisted(step, request.tools);

      held.delete(thread);

      if (tool === undefined) {
        reply(res, `fixture_${ String(turn) }`, step);
      } else if (performance.now() - since > HOLD_LIMIT) {
        stall = `lab provider: no model request listed ${ tool } within `
          + `${ String(HOLD_LIMIT) } ms; rerun with less load on the machine, `
          + 'or check that its MCP server serves it';
        reply(res, `fixture_${ String(turn) }`, 'finish');
      } else {
        held.set(thread, { step, index, since });
        setTimeout(() => {
          reply(res, `fixture_${ String(turn) }_hold`, HOLD);
        }, HOLD_PAUSE);
      }
    });
  });

  server.listen(0, '127.0.0.1');
  await once(server, 'listening');

  const address = server.address();

  if (typeof address !== 'object' || address === null) {
    throw new Error('Missing loopback port');
  }

  const modelPath = join(lab.codex, 'models.json');

  if (options.version === undefined && options.models === undefined) {
    // Existing scenarios also edit the catalog text, so keep its original formatting.
    copyFileSync(join(import.meta.dirname, 'models.json'), modelPath);
  } else {
    writeFileSync(modelPath, JSON.stringify({
      models: models.map((slug, index) => ({ ...catalog.models[0], slug, display_name: slug,
        supported_reasoning_levels: LEVELS, priority: index + 1, multi_agent_version: version })),
    }));
  }

  writeFileSync(join(lab.codex, 'config.toml'), `model = ${ JSON.stringify(models[0]) }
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

  return { ...probe, stalled: () => stall, close() {
    server.close();
    server.closeAllConnections();
  } };
}

function grantStore(lab: Lab): string {
  const directory = join(lab.root, 'home/.yapus');

  mkdirSync(directory, { recursive: true, mode: 0o700 });

  return `[sandbox_workspace_write]\nwritable_roots = [${ JSON.stringify(directory) }]\n`;
}

function readRequest(req: IncomingMessage, bytes: Buffer, models: readonly string[]):
(Record<string, unknown> & { model: string }) | undefined {
  if (req.url !== '/v1/responses') {
    return undefined;
  }

  const request: unknown = JSON.parse(bytes.toString('utf8'));

  return isRecord(request) && typeof request.model === 'string' && models.includes(request.model)
    ? { ...request, model: request.model } : undefined;
}

function withVersion(step: Step, version: Version): Step {
  if (version === 'v1') {
    return step;
  }

  const convert = (part: Output): Output => part === 'spawn'
    ? nativeSteps.spawnCall(version, FIXTURE_CHILD) : part;

  return typeof step === 'object' && 'batch' in step
    ? { batch: step.batch.map(convert) } : convert(step);
}

function nextStep(script: Script, probe: Probe, thread: string): Step {
  const turn = probe.messages.length;
  const step = typeof script === 'function' ? script(probe, thread) : script[turn - 1];

  return turn < 30 ? step ?? 'finish' : 'finish';
}

// The first MCP tool a step calls that the request's tools do not hold.
function findUnlisted(step: Step, tools: unknown): string | undefined {
  const listed = new Set((Array.isArray(tools) ? tools : []).filter(isRecord).flatMap((group) =>
    Array.isArray(group.tools) ? group.tools.filter(isRecord)
      .map((tool) => `${ String(group.name) }__${ String(tool.name) }`) : []));
  const outputs = typeof step === 'object' && 'batch' in step ? step.batch : [step];

  return outputs.flatMap((part) => {
    const action = findAction(part);

    return action !== undefined && 'namespace' in action && action.namespace.startsWith('mcp__')
      ? [`${ action.namespace }__${ action.name }`] : [];
  }).find((tool) => !listed.has(tool));
}

function findAction(part: Output): Exclude<Output, string> | undefined {
  if (typeof part === 'object') {
    return part;
  }

  return part === 'patch' || part === 'finish' ? undefined : STEPS[part];
}

function reply(res: ServerResponse, id: string, step: Step): void {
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

  // Codex answers no call of its hosted web search; the provider's response holds the
  // result, so a turn that searches sends these items and its message in one response.
  if (typeof step === 'object' && ('search' in step || 'open' in step)) {
    const action = 'search' in step ? { type: 'search', query: step.search }
      : { type: 'open_page', url: step.open };

    return { id, type: 'web_search_call', status: 'completed', action };
  }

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
