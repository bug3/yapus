import { existsSync, readdirSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { activeRun } from '../../shared/afk/active-run.ts';
import { hashText } from '../../shared/files/hash-text.ts';
import { withLock } from '../../shared/files/with-lock.ts';
import { writeRecord } from '../../shared/files/write-record.ts';
import { type Fields, readRecord } from '../../shared/files/read-record.ts';
import { projectIdentity } from '../../shared/history/project-identity.ts';
import { isRecord } from '../../shared/is-record.ts';
import { limits } from '../../shared/orchestra/limits.ts';
import {
  getSessionsDirectory, listSessionRecords,
} from '../../shared/settings/list-session-records.ts';
import { readLimit } from '../../shared/settings/read-limit.ts';
import { readMode } from '../../shared/settings/read-mode.ts';
import { codexStateRoot, userData } from '../../shared/store/layout/machine-store.ts';
import { OPERATOR, operatorDefinition } from '../package/native-agent.ts';
import type { Hook } from '../session/read-hook.ts';
import { context, deny } from '../session/run-hook.ts';
import { currentSlot } from './jobs/current-slot.ts';
import { CAPACITY, type Job, NATIVE_ROLE, reserve, settle, snapshot } from './jobs/ledger.ts';
import { validateReturn } from './roles/prepare-task.ts';

const RETURN = 'Open the return with DONE, PARTIAL, QUESTIONS or BLOCKED on a line of its own.';
const SPAWN = 'spawn_agent';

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

      if ((typeof run.endedAt === 'string' && Number.isFinite(Date.parse(run.endedAt)))
        || (typeof run.deadline === 'string' && Date.parse(run.deadline) < Date.now())) {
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

  if (input.tool_name !== SPAWN || !isRecord(args) || args.agent_type !== OPERATOR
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

function childId(response: unknown): string | undefined {
  let reply = response;

  if (typeof response === 'string') {
    try {
      reply = JSON.parse(response);
    } catch {
      return undefined;
    }
  }

  return isRecord(reply) && typeof reply.agent_id === 'string' && reply.agent_id !== ''
    ? reply.agent_id : undefined;
}

function finish(directory: string, job: Job, text: string): void {
  const verdict = validateReturn(text);

  settle(directory, job.id, {
    generation: job.generation, state: verdict === '' ? 'failed' : 'completed',
    ...verdict === '' ? { text: 'Missing operator verdict' } : { verdict, text },
  });
}

// SubagentStart precedes the response and has no call id. Pair only by the
// returned thread id. Serialize the two hooks in case the child finishes first.
function bind(directory: string, input: Fields): void {
  const returns = join(directory, 'returns');

  withLock(returns, () => {
    const job = snapshot(directory).jobs.find((entry) => entry.role === NATIVE_ROLE
      && entry.call === input.tool_use_id && entry.state === 'reserved');

    if (job === undefined) {
      return;
    }

    const thread = childId(input.tool_response);
    const { generation, id } = job;

    if (thread === undefined) {
      settle(directory, id, { generation, state: 'failed', text: 'No operator id in the reply' });

      return;
    }

    const path = join(returns, hashText(thread));

    if (settle(directory, id, { generation, state: 'running', thread }) && existsSync(path)) {
      const { text } = readRecord(path);

      if (typeof text === 'string') {
        finish(directory, job, text);
        unlinkSync(path);
      }
    }
  });
}

function returned(directory: string, thread: string, text: string): void {
  const returns = join(directory, 'returns');

  withLock(returns, () => {
    const jobs = snapshot(directory).jobs.filter((entry) => entry.role === NATIVE_ROLE);
    const job = jobs.find((entry) => entry.thread === thread);

    if (job?.state === 'running') {
      finish(directory, job, text);
    } else if (job === undefined && jobs.some((entry) => entry.state === 'reserved')) {
      writeRecord(join(returns, hashText(thread)), { text });
    }
  });
}

export function nativeEvent(hook: Hook): Fields | undefined {
  const { input, event, root } = hook;
  const directory = join(hook.runtime, 'orchestra');

  if (event === 'PostToolUse' && input.tool_name === SPAWN && input.agent_id === undefined) {
    bind(directory, input);

    return undefined;
  }

  if (input.agent_type !== OPERATOR || typeof input.agent_id !== 'string') {
    return undefined;
  }

  if (event === 'SubagentStart') {
    return context(event, [
      'Use only the MCP tools in the brief with their original approvals.',
      operatorDefinition(root).instructions, RETURN,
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
