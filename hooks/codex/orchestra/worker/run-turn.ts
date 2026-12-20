import { isRecord } from '../../../shared/is-record.ts';
import { type Fields, field } from '../../../shared/files/read-record.ts';
import type { Invocation } from '../register.ts';
import type { Selection } from '../roles/select-worker.ts';
import { limits } from '../../../shared/orchestra/limits.ts';
import { shouldShorten } from './should-shorten.ts';
import { type Access, type Ending, endWorker, openWorker } from './open-worker.ts';

export interface Task {
  readonly selection: Selection;
  readonly instructions: string;
  // A titled worker's thread stays in the client's history, its title ending in its state.
  readonly title?: string;
  readonly webSearch?: string;
  // Read-only when absent.
  readonly access?: Access;
  readonly input: string;
  readonly timeout: number;
  readonly signal: AbortSignal;
  readonly structured?: boolean;
  readonly onShorten?: () => void;
  readonly clarify?: (answer: string) => string | undefined;
  // Throws when an answer does not finish the job, before the title takes its last state.
  readonly accept?: (answer: string) => void;
  readonly starting?: () => void;
  readonly started: (thread: string) => void;
  readonly ended?: (state: Ending) => void;
}

export async function runTurn(
  request: Invocation, task: Task, open = openWorker,
): Promise<string> {
  const deadline = AbortSignal.any([task.signal, AbortSignal.timeout(task.timeout)]);
  // The worker's end and the deadline as it then stood: a cancel after that keeps the
  // worker's own error.
  const end: { state?: Ending; isAborted?: boolean } = {};

  function ended(state: Ending): void {
    end.state = state;
    end.isAborted = deadline.aborted;
    task.ended?.(state);
  }

  try {
    return await execute(request, {
      ...task, signal: deadline, cancel: task.signal, ended,
    }, open);
  } catch (error) {
    if (!(end.isAborted ?? deadline.aborted)) {
      throw error;
    }

    const isCancelled = end.state === undefined ? task.signal.aborted : end.state === 'cancelled';

    throw new Error(isCancelled ? 'Worker cancelled'
      : `Worker timed out after ${ String(task.timeout / 1000) } seconds`, { cause: error });
  }
}

async function execute(
  request: Invocation, task: Task & { readonly cancel: AbortSignal }, open: typeof openWorker,
): Promise<string> {
  const { signal: deadline } = task;
  let text: string;
  let owner = '';
  let done = Promise.withResolvers<Fields>();
  let isDone = false;

  task.signal.throwIfAborted();
  const worker = await open(request, task, (method, params) => {
    if (params.threadId !== owner) {
      return;
    }

    if (method === 'item/completed' && isRecord(params.item)
      && params.item.type === 'agentMessage' && typeof params.item.text === 'string') {
      ({ text } = params.item);
    }

    if (method === 'turn/completed' && isRecord(params.turn)) {
      done.resolve(params.turn);
    }
  });
  const { server, threadId } = worker;

  owner = threadId;

  try {
    let { input } = task;

    for (let attempt = 0; attempt < 2; attempt++) {
      deadline.throwIfAborted();
      done = Promise.withResolvers<Fields>();
      text = '';

      const { turn } = await server.call('turn/start', {
        threadId, effort: task.selection.effort, input: [{ type: 'text', text: input }],
      });

      if (!isRecord(turn)) {
        throw new Error('Missing worker turn');
      }

      const turnId = field(turn, 'id');
      const aborted = new Promise<undefined>((resolve) => {
        if (deadline.aborted) {
          resolve(undefined);

          return;
        }

        deadline.addEventListener('abort', () => {
          resolve(undefined);
        }, { once: true });
      });
      const completed = await Promise.race([done.promise, aborted, server.stopped]);

      if (deadline.aborted) {
        // Send the interrupt, then close the isolated process even if it never replies.
        void server.call('turn/interrupt', { threadId, turnId }).catch(() => undefined);
        deadline.throwIfAborted();
      }

      if (completed?.id !== turnId || completed.status !== 'completed' || text.trim() === '') {
        throw new Error('No completed turn with evidence');
      }

      const retry = attempt === 0 ? task.clarify?.(text) : undefined;

      if (retry !== undefined) {
        input = retry;
        continue;
      }

      if (!shouldShorten(text, attempt > 0, task.structured === true)) {
        const answer = text.trim();

        task.accept?.(answer);
        isDone = true;

        return answer;
      }

      task.onShorten?.();
      input = `Shorten the same answer to ${ String(limits.returnCharacters) } characters. `
      + 'Keep the status and evidence. State what you omitted.';
    }

    throw new Error('No worker return');
  } finally {
    await endWorker(worker, task, isDone);
    await worker.close();
  }
}
