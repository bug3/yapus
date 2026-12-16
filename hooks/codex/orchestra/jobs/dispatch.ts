import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { settingsRoot } from '../../../shared/history/machine-root.ts';
import { readLimit } from '../../../shared/settings/read-limit.ts';
import { getFirstLine } from '../../../shared/get-first-line.ts';
import { type Fields, field } from '../../../shared/files/read-record.ts';
import type { Invocation } from '../register.ts';
import { type Change, readChange } from '../review/read-change.ts';
import { reviewTask } from '../review/review-task.ts';
import { verdict } from '../review/verdict.ts';
import { runTurn } from '../worker/run-turn.ts';
import { isPending, reserve, settle, snapshot } from './ledger.ts';

export type Jobs = Map<string, AbortController>;

const TIMEOUT = 180000;
const CAPACITY = 4;

export async function dispatch(request: Invocation, jobs: Jobs): Promise<Fields> {
  const { args, name, runtime } = request;
  const directory = join(runtime, 'orchestra');

  if (name === 'start') {
    return launch(request, directory, jobs);
  }

  if (!['status', 'result', 'cancel', 'reconnect'].includes(name)) {
    throw new Error('Unknown Orchestra operation');
  }

  const id = field(args, 'id');
  const find = () => snapshot(directory).jobs.find((job) => job.id === id);
  const controller = jobs.get(id);

  if (name === 'cancel' && find() !== undefined) {
    controller?.abort();
  }

  const deadline = performance.now() + (name === 'result' ? 2500 : 0);
  let job = find();

  while (job !== undefined && isPending(job) && performance.now() < deadline) {
    await wait(40);
    job = find();
  }

  if (job === undefined) {
    throw new Error('No such job in this session');
  }

  if (isPending(job) && controller === undefined) {
    return { id, state: 'unknown', detail: 'Verify the original controller before recovery' };
  }

  if (job.verdict !== undefined && readChange(request.initial, request.env).tree !== job.tree) {
    return { id, state: 'stale', detail: 'The reviewed tree changed. Request a new review' };
  }

  return {
    id, state: job.state, role: job.role, verdict: job.verdict,
    text: name === 'result' ? job.text : undefined,
  };
}

function launch(request: Invocation, directory: string, jobs: Jobs): Fields {
  const { args, initial, env, call } = request;

  if (args.role !== 'diff-reviewer') {
    throw new Error('Select a supported role');
  }

  const setting = readLimit(settingsRoot(env.HOME ?? ''), request.session);

  if (setting.kind === 'invalid' || !Number.isSafeInteger(setting.value)) {
    throw new Error('Invalid launch limit');
  }

  const limit = setting.value;
  const change = readChange(initial, env);
  const task = reviewTask(request, change);
  const admission = reserve(directory, {
    call, role: args.role, limit, capacity: CAPACITY, generation: 1, tree: change.tree,
  });
  const { id, kind } = admission;

  if (kind === 'reserved') {
    const controller = new AbortController();

    jobs.set(id, controller);

    const work = { id, directory, change, controller };

    void execute(request, task, work).catch((error: unknown) => {
      process.stderr.write(`Orchestra job state unresolved. ${ getFirstLine(error) }\n`);
    }).finally(() => jobs.delete(id));
  }

  return { id, state: kind };
}

interface Work {
  readonly id: string;
  readonly directory: string;
  readonly change: Change;
  readonly controller: AbortController;
}

async function execute(
  request: Invocation,
  task: ReturnType<typeof reviewTask>,
  work: Work,
): Promise<void> {
  const { id, directory, change, controller } = work;
  const { signal } = controller;
  const generation = 1;

  try {
    const text = await runTurn(request, {
      ...task, signal, timeout: TIMEOUT, started(thread) {
        if (!settle(directory, id, { generation, state: 'running', thread })) {
          throw new Error('Lost job ownership');
        }
      },
    });
    const decision = verdict(text, change.paths);

    signal.throwIfAborted();

    if (decision === undefined || readChange(request.initial, request.env).tree !== change.tree) {
      throw new Error('Incomplete review or changed worktree');
    }

    settle(directory, id, { generation, state: 'completed', text, verdict: decision });
  } catch (error) {
    settle(directory, id, {
      generation, state: signal.aborted ? 'cancelled' : 'failed', text: getFirstLine(error),
    });
  }
}
