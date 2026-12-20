import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { codexStateRoot } from '../../../shared/store/layout/machine-store.ts';
import { dive } from '../../contextus/research/dive.ts';
import { readLimit } from '../../../shared/settings/read-limit.ts';
import { getFirstLine } from '../../../shared/get-first-line.ts';
import { type Fields, field } from '../../../shared/files/read-record.ts';
import type { Invocation } from '../register.ts';
import { readMode } from '../../../shared/settings/read-mode.ts';
import { currentSlot } from './current-slot.ts';
import { prepareTask, type Prepared, validateAnswer } from '../roles/prepare-task.ts';
import { type Selection, selectWorker } from '../roles/select-worker.ts';
import { isPrivatePath } from '../review/is-private-path.ts';
import { readChange } from '../review/read-change.ts';
import type { Ending } from '../worker/open-worker.ts';
import { runTurn } from '../worker/run-turn.ts';
import { author } from './observe-proposal.ts';
import { localAnswer } from './observe-tool.ts';
import {
  isOrphaned, isPending, type Job, reserve, settle, snapshot,
} from './ledger.ts';

export type Jobs = Map<string, AbortController>;

const CAPACITY = 4;
// The refusals of readChange that describe the tree it read, as `review/read-change.ts`
// words them.
const CHANGED = new RegExp('^(?:The diff is empty|Untracked files are outside the diff'
  + '|Cannot review an incomplete|Resolve the staged and unstaged gitlink)');

export async function dispatch(request: Invocation, jobs: Jobs): Promise<Fields> {
  const { args, name, runtime } = request;
  const directory = join(runtime, 'orchestra');

  if (name === 'dive' || (typeof args.id === 'string' && args.id.startsWith('dive-'))) {
    return dive(request, jobs);
  }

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
    // A controller that is gone does not show that its worker ended, so the job stays
    // pending and keeps its launch, its capacity, its paths and its work slot.
    if (job.state !== 'unknown' && isOrphaned(job)) {
      settle(directory, id, { generation: job.generation, state: 'unknown' });
    }

    return { id, state: 'unknown', detail: 'Verify the original controller before recovery' };
  }

  if (job.verdict !== undefined && ['diff-reviewer', 'bug-hunter'].includes(job.role)
    && !isCurrent(request, job)) {
    return { id, state: 'stale', detail: 'The reviewed tree changed. Request a new review' };
  }

  return {
    id, state: job.state, role: job.role, verdict: job.verdict, selection: job.selection,
    text: name === 'result' ? job.text : undefined, shortened: job.shortened,
  };
}

// A diff whose tree can no longer be reviewed, such as one a commit emptied, shows no
// current tree; a Git run that fails or runs out of time shows nothing and throws on.
function isCurrent(request: Invocation, job: Job): boolean {
  try {
    return readChange(request.initial, request.env, job.base).tree === job.tree;
  } catch (error) {
    if (CHANGED.test(getFirstLine(error))) {
      return false;
    }

    throw error;
  }
}

function launch(request: Invocation, directory: string, jobs: Jobs): Fields {
  const { args, env, call } = request;

  const mode = readMode(codexStateRoot(env), request.session);

  if (mode.kind !== 'value' || mode.value === 'off') {
    throw new Error('Orchestra disabled. Check the switch before launching');
  }

  const setting = readLimit(codexStateRoot(env), request.session);

  if (setting.kind === 'invalid' || !Number.isSafeInteger(setting.value)) {
    throw new Error('Invalid launch limit');
  }

  const direct = localAnswer(request, directory);

  if (direct !== undefined) {
    return direct;
  }

  const limit = setting.value;
  const task = prepareTask(request);
  const { role, change } = task;

  // The task carries the text of its paths to a worker, both sides of a rename among them.
  const held = change.paths.filter(isPrivatePath);

  if (held.length > 0) {
    throw new Error(`Do not send private state or credential files to a worker: ${
      held.join(', ') }`);
  }

  const selection = selectWorker(request, role);
  const slot = currentSlot(request);
  const generation = slot?.generation ?? 1;
  const admission = reserve(directory, {
    call, role, selection, limit, capacity: CAPACITY, generation, tree: change.tree,
    paths: change.paths,
    ...slot === undefined ? {} : { slot },
    ...role === 'diff-reviewer' ? author(directory, change.paths, request) : {},
    ...change.planDigest === undefined ? {} : { planDigest: change.planDigest },
    ...typeof args.slice === 'string' ? { slice: args.slice } : {},
    ...typeof args.base === 'string' ? { base: args.base } : {},
  });
  const { id, kind } = admission;

  if (kind === 'reserved') {
    const controller = new AbortController();

    jobs.set(id, controller);

    const work = { id, directory, generation, controller, selection };

    void execute(request, task, work).catch((error: unknown) => {
      process.stderr.write(`Orchestra job state unresolved. ${ getFirstLine(error) }\n`);
    }).finally(() => jobs.delete(id));
  }

  return { id, state: kind };
}

interface Work {
  readonly id: string;
  readonly selection: Selection;
  readonly directory: string;
  readonly generation: number;
  readonly controller: AbortController;
}

async function execute(
  request: Invocation,
  task: Prepared,
  work: Work,
): Promise<void> {
  const { id, directory, generation, controller } = work;
  const { signal } = controller;
  let isShortened = false;
  // The state the worker ended in, which a cancel arriving after that leaves as it is.
  const end: { state?: Ending } = {};

  try {
    const { model, effort } = work.selection;
    let decision = '';
    const text = await runTurn(request, {
      ...task, selection: work.selection, signal,
      title: `Yapus ${ task.role } ${ id.slice(0, 8) } · ${ model } · ${ effort }`,
      accept(answer) {
        decision = validateAnswer(task, answer);
        signal.throwIfAborted();

        if (decision === '' || prepareTask(request).change.tree !== task.change.tree) {
          throw new Error('Incomplete answer or changed worktree');
        }
      }, onShorten() {
        isShortened = true;
      }, started(thread) {
        if (!settle(directory, id, { generation, state: 'running', thread })) {
          throw new Error('Lost job ownership');
        }
      }, ended(state) {
        end.state = state;
      },
    });

    settle(directory, id, {
      generation, state: 'completed', text, verdict: decision, shortened: isShortened,
    });
  } catch (error) {
    const isCancelled = end.state === undefined ? signal.aborted : end.state === 'cancelled';

    settle(directory, id, {
      generation, state: isCancelled ? 'cancelled' : 'failed', text: getFirstLine(error),
    });
  }
}
