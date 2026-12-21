import { isRecord } from '../../../hooks/shared/is-record.ts';

export const VERSIONS = ['v1', 'v2'] as const;

export type Version = typeof VERSIONS[number];

const NAMESPACES = { v1: 'multi_agent_v1', v2: 'collaboration' } as const;
const WAIT_LIMIT = 10000;

interface NativeStep {
  readonly namespace: string;
  readonly name: string;
  readonly args: Readonly<Record<string, unknown>>;
}

type SpawnArgs = Readonly<Record<'task_name' | 'message', string> & Record<string, unknown>>;

function spawnCall(
  version: Version, { task_name: taskName, ...args }: SpawnArgs,
): NativeStep {
  return { namespace: NAMESPACES[version], name: 'spawn_agent',
    args: version === 'v1' ? args : { fork_turns: 'none', task_name: taskName, ...args } };
}

function waitCall(
  version: Version, targets: readonly string[], timeout = WAIT_LIMIT,
): NativeStep {
  return { namespace: NAMESPACES[version], name: 'wait_agent',
    args: version === 'v1' ? { targets, timeout_ms: timeout } : { timeout_ms: timeout } };
}

function stopCall(version: Version, target: string): NativeStep {
  return { namespace: NAMESPACES[version],
    name: version === 'v1' ? 'close_agent' : 'interrupt_agent', args: { target } };
}

function agentIds(input: string): string[] {
  const messages = parseJson(input);

  if (!Array.isArray(messages)) {
    return [];
  }

  const records = messages.filter(isRecord);
  const spawns = new Map(records.filter((call) => call.type === 'function_call'
    && call.name === 'spawn_agent' && typeof call.call_id === 'string'
    && (call.namespace === NAMESPACES.v1 || call.namespace === NAMESPACES.v2))
    .map((call) => [call.call_id, call.namespace]));
  const ids = records.flatMap((message) => {
    if (message.type !== 'function_call_output' || !spawns.has(message.call_id)) {
      return [];
    }

    const reply = parseJson(message.output);

    if (!isRecord(reply)) {
      return [];
    }

    const isV1 = spawns.get(message.call_id) === NAMESPACES.v1;
    const id = isV1 ? reply.agent_id : reply.task_name;
    const pattern = isV1 ? /^[0-9a-f-]{36}$/ : /^\/root\/[a-z0-9_]+(?:\/[a-z0-9_]+)*$/;

    return typeof id === 'string' && pattern.test(id) ? [id] : [];
  });

  return [...new Set(ids)];
}

function parseJson(text: unknown): unknown {
  if (typeof text !== 'string') {
    return undefined;
  }

  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

export const nativeSteps = { spawnCall, waitCall, stopCall, agentIds } as const;
