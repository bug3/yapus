import { existsSync, readdirSync, realpathSync, statSync, unlinkSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { join, sep } from 'node:path';
import { activeRun } from '../../shared/afk/active-run.ts';
import { hashText } from '../../shared/files/hash-text.ts';
import { withLock } from '../../shared/files/with-lock.ts';
import { writeRecord } from '../../shared/files/write-record.ts';
import { type Fields, readRecord } from '../../shared/files/read-record.ts';
import { projectIdentity } from '../../shared/history/project-identity.ts';
import { isRecord } from '../../shared/is-record.ts';
import { isSafeId } from '../../shared/is-safe-id.ts';
import { limits } from '../../shared/orchestra/limits.ts';
import {
  getSessionsDirectory, listSessionRecords,
} from '../../shared/settings/list-session-records.ts';
import { readLimit } from '../../shared/settings/read-limit.ts';
import { readMode } from '../../shared/settings/read-mode.ts';
import { codexStateRoot, userData } from '../../shared/store/layout/machine-store.ts';
import { nativeAgent, agentDefinition } from '../package/agents/native-agent.ts';
import type { Hook } from '../session/read-hook.ts';
import { context, deny } from '../session/run-hook.ts';
import { currentSlot } from './jobs/current-slot.ts';
import { CAPACITY, type Job, NATIVE_ROLE, nativeJobs, reserve, settle } from './jobs/ledger.ts';
import type { Invocation } from './register.ts';
import { validateReturn } from './roles/prepare-task.ts';

const RETURN = 'Open the return with DONE, PARTIAL, QUESTIONS or BLOCKED on a line of its own.';
const OPERATOR = nativeAgent.operator;
const SPAWN = 'spawn_agent';
const RECONNECT_MS = 5000;

export function isNative(tool: unknown): boolean {
  return tool === SPAWN || tool === 'spawn_agents_on_csv' || tool === 'resume_agent';
}

function folders(path: string): string[] {
  return existsSync(path) ? readdirSync(path, { withFileTypes: true })
    .filter((entry) => entry.isDirectory()).map((entry) => join(path, entry.name)) : [];
}

// Claude Code keeps a run in the state of its own profile and origin. A linked
// worktree shares the repository even when neither path is the session's cwd.
function claudeRun({ home, initial, env }: Hook): boolean {
  const state = join(userData(home), 'state/claude');
  const origins = folders(state).flatMap(folders);
  const repository = projectIdentity(initial, env).id;

  for (const origin of origins) {
    if (!existsSync(getSessionsDirectory(origin))) {
      continue;
    }

    for (const entry of listSessionRecords(origin)) {
      if (entry.plugin !== 'autonomia' || entry.name !== 'afk.json') {
        continue;
      }

      const run = readRecord(entry.path);

      if (typeof run.endedAt === 'string' && Number.isFinite(Date.parse(run.endedAt))) {
        continue;
      }

      const roots = [run.projectRoot, run.workRoot].filter((root) => typeof root === 'string');

      if (roots.length === 0 || roots.some((root) => !existsSync(root)
        || projectIdentity(root, env).id === repository)) {
        return true;
      }
    }
  }

  return false;
}

export function admitNative(hook: Hook): Fields | undefined {
  const { input, runtime, initial, env, session, version } = hook;
  const { tool_input: args, tool_use_id: call, turn_id: turn } = input;

  if (input.tool_name !== SPAWN || !isRecord(args) || args.agent_type !== OPERATOR.name
    || input.agent_id !== undefined || input.agent_type !== undefined
    || input.parent_thread_id !== undefined || typeof call !== 'string' || call.trim() === ''
    || typeof turn !== 'string' || turn.trim() === '') {
    return deny('Use Yapus Orchestra for managed work. Direct agents have no budget reservation.');
  }

  const directory = join(runtime, 'orchestra');
  const stamp = join(directory, 'active.json');
  const receipt = existsSync(stamp) ? readRecord(stamp) : undefined;
  const settings = codexStateRoot(env);
  const mode = readMode(settings, session);
  const limit = readLimit(settings, session);

  if (receipt?.format !== 1 || receipt.initial !== initial || receipt.version !== version
    || typeof receipt.epoch !== 'string' || receipt.turn !== turn
    || mode.kind !== 'value' || mode.value !== 'on' || limit.kind !== 'value'
    || !Number.isSafeInteger(limit.value)) {
    return deny('Check Orchestra startup, the current turn and the launch limit.');
  }

  if (activeRun(initial, env) || existsSync(join(settings, 'afk-active')) || claudeRun(hook)) {
    return deny('Finish the active run before starting an MCP operator.');
  }

  const slot = currentSlot(hook);
  const admission = reserve(directory, {
    call, role: NATIVE_ROLE, tree: '', capacity: CAPACITY, limit: limit.value,
    generation: slot?.generation ?? 1, ...slot === undefined ? {} : { slot },
  });

  return admission.kind === 'reserved' ? undefined
    : deny(`Operator launch refused (${ admission.kind }). Check the existing jobs.`);
}

function record(response: unknown): Fields | undefined {
  let reply = response;

  if (typeof response === 'string') {
    try {
      reply = JSON.parse(response);
    } catch {
      return undefined;
    }
  }

  return isRecord(reply) ? reply : undefined;
}

// Only the parent hook supplies this path. A stop has no call id, so even one
// waiting child is insufficient without the matching spawn and its output.
async function recordedChild(
  request: Invocation, call: string,
): Promise<Fields | undefined> {
  const { transcript, profile, session } = request;

  if (transcript === undefined) {
    return undefined;
  }

  try {
    const path = realpathSync(transcript);

    if (!path.startsWith(join(profile, 'sessions') + sep) || !statSync(path).isFile()) {
      return undefined;
    }

    await using file = await open(path);
    const signal = AbortSignal.timeout(RECONNECT_MS);
    const reply = await spawnReply(file.readLines({ signal }), session, call);

    return signal.aborted ? undefined : reply;
  } catch {
    // Missing or unreadable history leaves the launch pending.
    return undefined;
  }
}

async function spawnReply(
  lines: AsyncIterable<string>, session: string, call: string,
): Promise<Fields | undefined> {
  let hasParent = false;
  let hasSpawn = false;
  let reply: Fields | undefined;

  for await (const line of lines) {
    const row = record(line);

    if (!isRecord(row?.payload)) {
      return undefined;
    }

    const { payload } = row;

    if (row.type === 'session_meta') {
      if (hasParent || payload.id !== session) {
        return undefined;
      }

      hasParent = true;
    } else if (row.type === 'response_item' && payload.call_id === call) {
      if (!hasParent || reply !== undefined) {
        return undefined;
      }

      if (!hasSpawn && payload.type === 'function_call' && payload.name === SPAWN
        && payload.namespace === 'multi_agent_v1'
        && record(payload.arguments)?.agent_type === OPERATOR.name) {
        hasSpawn = true;
      } else if (hasSpawn && payload.type === 'function_call_output') {
        reply = record(payload.output);

        if (reply === undefined) {
          return undefined;
        }
      } else {
        return undefined;
      }
    }
  }

  return reply;
}

export async function reconnectNative(request: Invocation, job: Job): Promise<void> {
  const response = job.state === 'running' ? { agent_id: job.thread }
    : await recordedChild(request, job.call);

  bind(join(request.runtime, 'orchestra'), job.call, response);
}

function finish(directory: string, job: Job, path: string): void {
  const { text } = readRecord(path);

  if (typeof text !== 'string') {
    return;
  }

  const verdict = validateReturn(text);

  if (settle(directory, job.id, {
    generation: job.generation, state: verdict === '' ? 'failed' : 'completed',
    ...verdict === '' ? { text: 'Missing operator verdict' } : { verdict, text },
  })) {
    unlinkSync(path);
  }
}

// SubagentStart precedes the response and has no call id. Pair only by the
// returned thread id. Serialize the two hooks in case the child finishes first.
function bind(directory: string, call: unknown, response: unknown): void {
  const thread = record(response)?.agent_id;

  if (!isSafeId(thread)) {
    return;
  }

  const returns = join(directory, 'returns');

  withLock(returns, () => {
    const job = nativeJobs(directory).find((entry) => entry.call === call);

    if (job === undefined) {
      return;
    }

    const { generation, id } = job;
    const path = join(returns, hashText(thread));
    const isBound = job.state === 'running' && job.thread === thread;

    if ((isBound || (job.state === 'reserved'
      && settle(directory, id, { generation, state: 'running', thread }))) && existsSync(path)) {
      finish(directory, job, path);
    }
  });
}

function returned(directory: string, thread: string, text: string): void {
  const returns = join(directory, 'returns');

  withLock(returns, () => {
    const jobs = nativeJobs(directory);
    const job = jobs.find((entry) => entry.thread === thread);
    const path = join(returns, hashText(thread));

    if (job?.state === 'running' || (job === undefined
      && jobs.some((entry) => entry.state === 'reserved'))) {
      if (!existsSync(path)) {
        writeRecord(path, { text });
      }

      if (job !== undefined) {
        finish(directory, job, path);
      }
    }
  });
}

export function nativeRole(hook: Hook): Fields | undefined {
  const { input, event, root } = hook;
  const directory = join(hook.runtime, 'orchestra');

  if (event === 'PostToolUse' && input.tool_name === SPAWN && input.agent_id === undefined) {
    bind(directory, input.tool_use_id, input.tool_response);

    return undefined;
  }

  if (input.agent_type !== OPERATOR.name || typeof input.agent_id !== 'string') {
    return undefined;
  }

  if (event === 'SubagentStart') {
    return context(event, [
      'Use only the MCP tools in the brief with their original approvals.',
      agentDefinition(root, OPERATOR).instructions, RETURN,
      `Use at most ${ String(limits.returnCharacters) } characters.`,
    ].join('\n'));
  }

  if (event !== 'SubagentStop') {
    return undefined;
  }

  const { last_assistant_message: message } = input;
  const text = typeof message === 'string' ? message : '';

  if (validateReturn(text) === '' && input.stop_hook_active !== true) {
    return { decision: 'block', reason: RETURN };
  }

  returned(directory, input.agent_id, text);

  return undefined;
}
