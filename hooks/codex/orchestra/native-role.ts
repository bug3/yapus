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
import { harnessHomes } from '../../shared/store/layout/harness-homes.ts';
import { codexStateRoot, userData } from '../../shared/store/layout/machine-store.ts';
import { nativeAgent, agentDefinition } from '../package/agents/native-agent.ts';
import type { Hook } from '../session/read-hook.ts';
import { context, deny } from '../session/run-hook.ts';
import { currentSlot } from './jobs/current-slot.ts';
import { CAPACITY, type Job, nativeJobs, reserve, settle } from './jobs/ledger.ts';
import type { Invocation } from './register.ts';
import { validateReturn } from './roles/prepare-task.ts';

const RETURN = 'Open the return with DONE, PARTIAL, QUESTIONS or BLOCKED on a line of its own.';
const OPERATOR = nativeAgent.operator;
const SPAWN = 'spawn_agent';
const V2_NAMESPACE = 'collaboration';
const V2_SPAWN = `${ V2_NAMESPACE }${ SPAWN }`;
const RECONNECT_MS = 5000;

export function isNativeSpawn(tool: unknown): boolean {
  return tool === SPAWN || tool === V2_SPAWN;
}

export function isNative(tool: unknown): boolean {
  return isNativeSpawn(tool) || tool === 'spawn_agents_on_csv' || tool === 'resume_agent'
    || tool === `${ V2_NAMESPACE }followup_task`;
}

function taskPath(name: unknown): string | undefined {
  return typeof name === 'string' && /^[a-z0-9_]+$/.test(name) ? `/root/${ name }` : undefined;
}

function jobTaskPath(job: Job): string | undefined {
  return 'taskPath' in job && typeof job.taskPath === 'string' ? job.taskPath : undefined;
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

  if (!isNativeSpawn(input.tool_name) || !isRecord(args) || args.agent_type !== OPERATOR.name
    || input.agent_id !== undefined || input.agent_type !== undefined
    || input.parent_thread_id !== undefined || typeof call !== 'string' || call.trim() === ''
    || typeof turn !== 'string' || turn.trim() === '') {
    return deny('Use Yapus Orchestra for managed work. Direct agents have no budget reservation.');
  }

  const task = input.tool_name === V2_SPAWN ? taskPath(args.task_name) : undefined;

  if (input.tool_name === V2_SPAWN && task === undefined) {
    return deny('Use a task_name of lowercase letters, digits and underscores for the operator.');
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
  const request = {
    call, role: OPERATOR.role, route: 'native' as const, tree: '',
    capacity: CAPACITY, limit: limit.value,
    generation: slot?.generation ?? 1, ...slot === undefined ? {} : { slot },
    ...task === undefined ? {} : { taskPath: task },
  };

  const admission = withLock(join(directory, 'returns'), () => {
    // Codex assigns a task path once. Never leave two reservations for the same path.
    if (task !== undefined && nativeJobs(directory).some((job) => jobTaskPath(job) === task
      && job.call !== call)) {
      return { kind: 'duplicate' } as const;
    }

    return reserve(directory, request);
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

function checkedRollout(transcript: string, profile: string): string | undefined {
  const path = realpathSync(transcript);

  return path.startsWith(realpathSync(join(profile, 'sessions')) + sep)
    && statSync(path).isFile() ? path : undefined;
}

// Only the parent hook supplies this path. A stop has no call id, so even one
// waiting child is insufficient without the matching spawn and proof it started.
async function recordedChild(request: Invocation, job: Job): Promise<string | undefined> {
  const { transcript, profile, session } = request;

  if (transcript === undefined) {
    return undefined;
  }

  try {
    const path = checkedRollout(transcript, profile);

    if (path === undefined) {
      return undefined;
    }

    await using file = await open(path);
    const signal = AbortSignal.timeout(RECONNECT_MS);
    const thread = await spawnReply(file.readLines({ signal }), session, job);

    return signal.aborted ? undefined : thread;
  } catch {
    // Missing or unreadable history leaves the launch pending.
    return undefined;
  }
}

async function spawnReply(
  lines: AsyncIterable<string>, session: string, job: Job,
): Promise<string | undefined> {
  const task = jobTaskPath(job);
  let hasParent = false;
  let hasSpawn = false;
  let reply: Fields | undefined;
  let started: string | undefined;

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
    } else if (row.type === 'response_item' && payload.call_id === job.call) {
      if (!hasParent || reply !== undefined) {
        return undefined;
      }

      const args = record(payload.arguments);

      if (!hasSpawn && payload.type === 'function_call' && payload.name === SPAWN
        && args?.agent_type === OPERATOR.name && (task === undefined
        ? payload.namespace === 'multi_agent_v1'
        : payload.namespace === V2_NAMESPACE && taskPath(args.task_name) === task)) {
        hasSpawn = true;
      } else if (hasSpawn && payload.type === 'function_call_output') {
        reply = record(payload.output);

        if (reply === undefined) {
          return undefined;
        }
      } else {
        return undefined;
      }
    } else if (task !== undefined && row.type === 'event_msg' && payload.type === 'item_completed'
      && isRecord(payload.item) && payload.item.type === 'SubAgentActivity'
      && payload.item.kind === 'started' && payload.item.id === job.call) {
      if (!hasSpawn || started !== undefined || payload.item.agent_path !== task
        || !isSafeId(payload.item.agent_thread_id)) {
        return undefined;
      }

      started = payload.item.agent_thread_id;
    }
  }

  if (task === undefined) {
    return isSafeId(reply?.agent_id) ? reply.agent_id : undefined;
  }

  return reply === undefined || reply.task_name === task ? started : undefined;
}

export async function reconnectNative(request: Invocation, job: Job): Promise<void> {
  const thread = job.state === 'running' ? job.thread : await recordedChild(request, job);

  bind(join(request.runtime, 'orchestra'), thread, (entry) => entry.call === job.call);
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

// Serialize binding and return in case the child finishes first.
function bind(directory: string, thread: unknown, matches: (job: Job) => boolean): void {
  if (!isSafeId(thread)) {
    return;
  }

  const returns = join(directory, 'returns');

  withLock(returns, () => {
    const job = nativeJobs(directory).find(matches);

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

async function startedTask(hook: Hook): Promise<string | undefined> {
  const { input, session, env } = hook;
  const { transcript_path: transcript, agent_id: thread } = input;

  if (typeof transcript !== 'string' || !isSafeId(thread)) {
    return undefined;
  }

  try {
    const path = checkedRollout(transcript, harnessHomes(env).codex);

    if (path === undefined) {
      return undefined;
    }

    await using file = await open(path);
    const signal = AbortSignal.timeout(RECONNECT_MS);

    for await (const line of file.readLines({ signal })) {
      const row = record(line);
      const meta = row?.payload;

      if (row?.type === 'session_meta' && isRecord(meta) && meta.id === thread
        && meta.parent_thread_id === session && meta.agent_role === OPERATOR.name
        && typeof meta.agent_path === 'string') {
        return meta.agent_path;
      }

      break;
    }
  } catch {
    // Reconnect can still pair a child from the parent's rollout.
    return undefined;
  }

  return undefined;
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

export async function nativeRole(hook: Hook): Promise<Fields | undefined> {
  const { input, event, root } = hook;
  const directory = join(hook.runtime, 'orchestra');

  if (event === 'PostToolUse' && input.tool_name === SPAWN && input.agent_id === undefined) {
    bind(directory, record(input.tool_response)?.agent_id, (job) =>
      job.call === input.tool_use_id && jobTaskPath(job) === undefined);

    return undefined;
  }

  if (input.agent_type !== OPERATOR.name || typeof input.agent_id !== 'string') {
    return undefined;
  }

  if (event === 'SubagentStart') {
    const task = await startedTask(hook);

    if (task !== undefined) {
      bind(directory, input.agent_id, (job) => jobTaskPath(job) === task);
    }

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
