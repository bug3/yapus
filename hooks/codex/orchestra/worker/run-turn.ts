import { isRecord } from '../../../shared/is-record.ts';
import { type Fields, field } from '../../../shared/files/read-record.ts';
import type { Invocation } from '../register.ts';
import type { Selection } from '../roles/select-worker.ts';
import { limits } from '../../../shared/orchestra/limits.ts';
import { shouldShorten } from './should-shorten.ts';
import { type Access, type Ending, endWorker, openWorker } from './open-worker.ts';

export type WebAction = { readonly kind: 'open'; readonly url: string }
  | { readonly kind: 'search'; readonly query: string };

function webActions(search: Fields): WebAction[] {
  const { action, results } = search;

  if (!isRecord(action)) {
    return [];
  }

  if (action.type === 'search') {
    const query = action.query ?? search.query;

    return typeof query === 'string' && query.trim() !== '' ? [{ kind: 'search', query }] : [];
  }

  if (action.type !== 'openPage') {
    return [];
  }

  // A single open can name its first page and return several, or have no results list.
  const urls = new Set([action.url, ...Array.isArray(results)
    ? results.flatMap((page: unknown) => isRecord(page) ? [page.url] : []) : []]);

  return [...urls].flatMap((url) =>
    typeof url === 'string' && url !== '' ? [{ kind: 'open', url }] : []);
}

export interface Task {
  readonly onWebAction?: (action: WebAction) => void;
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
  readonly turnStarted?: () => void;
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
  // Notifications can arrive before turn/start returns the id to match them against.
  const turns = new Map<string, { text: string; actions: WebAction[] }>();
  let owner = '';
  let done = Promise.withResolvers<Fields>();
  let isDone = false;

  task.signal.throwIfAborted();
  const worker = await open(request, task, (method, params) => {
    if (params.threadId !== owner) {
      return;
    }

    if (method === 'item/completed' && isRecord(params.item)) {
      const id = task.onWebAction !== undefined && typeof params.turnId === 'string'
        ? params.turnId : '';
      const turn = turns.get(id) ?? { text: '', actions: [] };

      if (params.item.type === 'agentMessage' && typeof params.item.text === 'string') {
        turn.text = params.item.text;
      }

      if (task.onWebAction !== undefined && params.item.type === 'webSearch' && id !== '') {
        turn.actions.push(...webActions(params.item));
      }

      turns.set(id, turn);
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
      turns.clear();

      const { turn } = await server.call('turn/start', {
        threadId, effort: task.selection.effort, input: [{ type: 'text', text: input }],
      });

      if (!isRecord(turn)) {
        throw new Error('Missing worker turn');
      }

      const turnId = field(turn, 'id');

      task.turnStarted?.();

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

      const response = turns.get(task.onWebAction === undefined ? '' : turnId);
      const text = response?.text ?? '';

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

        for (const action of response?.actions ?? []) {
          task.onWebAction?.(action);
        }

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
