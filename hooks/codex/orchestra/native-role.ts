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
import { hasActiveRun } from '../autonomia/afk/afk-places.ts';
import { nativeAgent, agentDefinition } from '../package/agents/native-agent.ts';
import type { Hook } from '../session/read-hook.ts';
import { context, deny } from '../session/run-hook.ts';
import { currentSlot } from './jobs/current-slot.ts';
import {
  CAPACITY, endReservation, isPending, type Job, nativeJobs, reserve, settle,
} from './jobs/ledger.ts';
import type { Invocation } from './register.ts';
import { validateReturn } from './roles/prepare-task.ts';

const RETURN = 'Open the return with DONE, PARTIAL, QUESTIONS or BLOCKED on a line of its own.';
const SHORTEN = `Use at most ${ String(limits.returnCharacters) } characters.`;
const RESTART = 'Start a new agent with spawn_agent.';
const OPERATOR = nativeAgent.operator;
const SPAWN = 'spawn_agent';
const V2_NAMESPACE = 'collaboration';
const V2_SPAWN = `${ V2_NAMESPACE }${ SPAWN }`;
// v1 closes a child by its id, v2 interrupts it by its id or task path.
const STOPS: readonly string[] = ['multi_agent_v1close_agent', `${ V2_NAMESPACE }interrupt_agent`];
const FOLLOWUP = `${ V2_NAMESPACE }followup_task`;
const RECONNECT_MS = 5000;

export function isNativeSpawn(tool: unknown): boolean {
  return tool === SPAWN || tool === V2_SPAWN;
}

export function isNativeStop(tool: unknown): boolean {
  return typeof tool === 'string' && STOPS.includes(tool);
}

export function isNative(tool: unknown): boolean {
  return isNativeSpawn(tool) || tool === 'spawn_agents_on_csv' || tool === 'resume_agent'
    || tool === FOLLOWUP;
}

function taskPath(name: unknown): string | undefined {
  return typeof name === 'string' && /^[a-z0-9_]+$/.test(name) ? `/root/${ name }` : undefined;
}

// v1 names a child by its thread, v2 by its task name or its path.
function names(target: string, job: Job): boolean {
  const path = jobTaskPath(job);

  return job.thread === target
    || (path !== undefined && (path === target || path === taskPath(target)));
}

function jobTaskPath(job: Job): string | undefined {
  return 'taskPath' in job && typeof job.taskPath === 'string' ? job.taskPath : undefined;
}

function ownsTask(job: Job, task: string): boolean {
  return jobTaskPath(job) === task && !(job.state === 'failed' && job.thread === undefined);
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

      const roots = [run.projectRoot, run.workRoot]
        .filter((root): root is string => typeof root === 'string' && existsSync(root));

      if (roots.length === 0
        || roots.some((root) => projectIdentity(root, env).id === repository)) {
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

  if (activeRun(initial, env) || hasActiveRun(settings, new Date().toISOString())
    || claudeRun(hook)) {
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
    if (task !== undefined && nativeJobs(directory).some((job) => ownsTask(job, task)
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

// What the parent's rollout holds of a reserved job's call: its function calls, whether one is
// the job's own operator spawn, its outputs and the children its started activities name.
interface Evidence {
  calls: number;
  isSpawn: boolean;
  readonly outputs: unknown[];
  readonly started: Fields[];
}

// A failed spawn brings no later hook, so the parent's next hook fails its reservation. The
// failed job leaves the pending places and keeps its launch.
export async function reconcileNative(hook: Hook): Promise<Fields | undefined> {
  const { input, runtime } = hook;
  const directory = join(runtime, 'orchestra');
  const { tool_name: tool, tool_input: args } = input;
  const target = hook.event === 'PreToolUse' && (tool === 'multi_agent_v1send_input'
    || tool === 'send_input' || tool === FOLLOWUP) && isRecord(args) ? args.target : undefined;

  if (input.agent_id !== undefined && typeof target !== 'string') {
    return undefined;
  }

  let jobs: readonly Job[] = [];

  try {
    jobs = nativeJobs(directory);

    if (input.agent_id === undefined) {
      await failStarts(hook, directory, jobs.filter((job) => job.state === 'reserved'));
    }
  } catch {
    // A ledger this cannot read or settle fails the operations that need it, not every hook.
  }

  return typeof target === 'string' && jobs.some((job) => !isPending(job) && names(target, job))
    ? deny(RESTART) : undefined;
}

async function failStarts(hook: Hook, directory: string, reserved: readonly Job[]): Promise<void> {
  const evidence = await spawnEvidence(hook, reserved);

  if (evidence.size === 0) {
    return;
  }

  withLock(join(directory, 'returns'), () => {
    for (const job of reserved) {
      const reason = failure(evidence.get(job.call));

      if (reason !== undefined) {
        endReservation(directory, job.id, {
          generation: job.generation, state: 'failed', text: reason,
        });
      }
    }
  });
}

function reservations(directory: string): readonly Job[] {
  return nativeJobs(directory).filter((job) => job.state === 'reserved');
}

async function spawnEvidence(
  { input, session, env }: Hook, jobs: readonly Job[],
): Promise<ReadonlyMap<string, Evidence>> {
  const { transcript_path: transcript } = input;

  if (jobs.length === 0 || typeof transcript !== 'string') {
    return new Map();
  }

  try {
    const path = checkedRollout(transcript, harnessHomes(env).codex);

    if (path === undefined) {
      return new Map();
    }

    await using file = await open(path);
    const signal = AbortSignal.timeout(RECONNECT_MS);
    const evidence = await readEvidence(file.readLines({ signal }), session, jobs);

    return signal.aborted ? new Map() : evidence;
  } catch {
    // Missing or unreadable history leaves the launch pending.
    return new Map();
  }
}

async function readEvidence(
  lines: AsyncIterable<string>, session: string, jobs: readonly Job[],
): Promise<ReadonlyMap<string, Evidence>> {
  const calls = new Map(jobs.map((job) => [job.call, job]));
  const evidence = new Map(jobs.map((job): [string, Evidence] =>
    [job.call, { calls: 0, isSpawn: false, outputs: [], started: [] }]));
  let hasParent = false;

  for await (const line of lines) {
    const row = record(line);
    const payload = row?.payload;

    if (!hasParent) {
      if (row?.type !== 'session_meta' || !isRecord(payload) || payload.id !== session) {
        return new Map();
      }

      hasParent = true;
    } else if (isRecord(payload) && row?.type === 'response_item'
      && typeof payload.call_id === 'string') {
      const job = calls.get(payload.call_id);
      const entry = evidence.get(payload.call_id);

      if (job !== undefined && entry !== undefined && payload.type === 'function_call') {
        entry.calls++;
        entry.isSpawn = isOperatorSpawn(payload, job);
      } else if (entry !== undefined && entry.calls > 0
        && payload.type === 'function_call_output') {
        // An output counts only after its call. One before it answered an earlier call.
        entry.outputs.push(payload.output);
      }
    } else if (isRecord(payload) && row?.type === 'event_msg' && payload.type === 'item_completed'
      && isRecord(payload.item) && payload.item.type === 'SubAgentActivity'
      && payload.item.kind === 'started' && typeof payload.item.id === 'string') {
      evidence.get(payload.item.id)?.started.push(payload.item);
    }
  }

  return evidence;
}

function isOperatorSpawn(payload: Fields, job: Job): boolean {
  const args = record(payload.arguments);
  const task = jobTaskPath(job);

  return payload.name === SPAWN && args?.agent_type === OPERATOR.name && (task === undefined
    ? payload.namespace === 'multi_agent_v1'
    : payload.namespace === V2_NAMESPACE && taskPath(args.task_name) === task);
}

function isOwnSpawn(evidence: Evidence | undefined): evidence is Evidence {
  return evidence?.calls === 1 && evidence.isSpawn && evidence.outputs.length <= 1;
}

// Only the job's own spawn answered once in plain text, with no child started, proves a failed
// start; a reply in JSON, a second record or another call keeps the reservation.
function failure(evidence: Evidence | undefined): string | undefined {
  const output = evidence?.outputs[0];

  return isOwnSpawn(evidence) && evidence.started.length === 0
    && isPlainText(output) ? output : undefined;
}

// Text that is no JSON of any kind and no JSON object or array cut short.
function isPlainText(output: unknown): output is string {
  if (typeof output !== 'string' || output.trim() === '' || /^\s*[[{]/.test(output)) {
    return false;
  }

  try {
    JSON.parse(output);

    return false;
  } catch {
    return true;
  }
}

// The child of the job's own spawn: its v2 started activity on the job's task path, or its v1
// reply.
function startedChild(job: Job, evidence: Evidence | undefined): string | undefined {
  if (!isOwnSpawn(evidence) || evidence.started.length > 1) {
    return undefined;
  }

  const [activity] = evidence.started;
  const task = jobTaskPath(job);

  if (task === undefined) {
    const thread = record(evidence.outputs[0])?.agent_id;

    return isSafeId(thread) ? thread : undefined;
  }

  return activity?.agent_path === task && isSafeId(activity.agent_thread_id)
    ? activity.agent_thread_id : undefined;
}

// An interrupted child sends no stop, so the interrupt ends its job. A child that has not
// bound is found by its id through its spawn in the parent's rollout.
async function interrupt(hook: Hook, directory: string, target: unknown): Promise<void> {
  if (typeof target !== 'string' || target.trim() === '') {
    return;
  }

  const matches = (entry: Job) => isPending(entry) && names(target, entry);
  const reserved = nativeJobs(directory).some(matches) ? [] : reservations(directory);
  const evidence = await spawnEvidence(hook, reserved);
  const call = reserved.find((job) => startedChild(job, evidence.get(job.call)) === target)?.call;

  withLock(join(directory, 'returns'), () => {
    const job = nativeJobs(directory).find((entry) => matches(entry)
      || (entry.state === 'reserved' && entry.call === call));

    if (job === undefined) {
      return;
    }

    const change = { generation: job.generation, state: 'cancelled' } as const;

    if (job.state === 'reserved') {
      endReservation(directory, job.id, change);
    } else {
      settle(directory, job.id, change);
    }
  });
}

function finish(directory: string, job: Job, path: string): void {
  const { text } = readRecord(path);

  if (typeof text !== 'string') {
    return;
  }

  const isOversized = text.length > limits.returnCharacters;
  const verdict = isOversized ? '' : validateReturn(text);

  if (settle(directory, job.id, {
    generation: job.generation, state: verdict === '' ? 'failed' : 'completed',
    ...verdict === ''
      ? { text: isOversized ? SHORTEN : 'Missing operator verdict' } : { verdict, text },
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

  if (event === 'PostToolUse' && isNativeStop(input.tool_name) && input.agent_id === undefined) {
    await interrupt(hook, directory,
      isRecord(input.tool_input) ? input.tool_input.target : undefined);

    return undefined;
  }

  if (input.agent_type !== OPERATOR.name || typeof input.agent_id !== 'string') {
    return undefined;
  }

  if (event === 'SubagentStart') {
    const task = await startedTask(hook);

    if (task !== undefined) {
      bind(directory, input.agent_id, (job) => ownsTask(job, task));
    }

    return context(event, [
      'Use only the MCP tools in the brief with their original approvals.',
      agentDefinition(root, OPERATOR).instructions, RETURN,
      SHORTEN,
    ].join('\n'));
  }

  if (event !== 'SubagentStop') {
    return undefined;
  }

  const { last_assistant_message: message } = input;
  const text = typeof message === 'string' ? message : '';

  const isOversized = text.length > limits.returnCharacters;

  if ((isOversized || validateReturn(text) === '') && input.stop_hook_active !== true) {
    const job = nativeJobs(directory).find((entry) => entry.thread === input.agent_id);

    // A child whose job an interrupt or a failed start ended gets no turn to correct.
    if (job !== undefined && !isPending(job)) {
      return undefined;
    }

    return { decision: 'block', reason: isOversized ? SHORTEN : RETURN };
  }

  returned(directory, input.agent_id, text);

  return undefined;
}
