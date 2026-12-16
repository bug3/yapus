import { isRecord } from '../../../shared/is-record.ts';
import { type Fields, field } from '../../../shared/files/read-record.ts';
import type { Invocation } from '../register.ts';
import { openWorker } from './open-worker.ts';

export interface Task {
  readonly instructions: string;
  readonly input: string;
  readonly timeout: number;
  readonly signal: AbortSignal;
  readonly started: (thread: string) => void;
}

export async function runTurn(request: Invocation, task: Task): Promise<string> {
  let text = '';
  let owner = '';
  const done = Promise.withResolvers<Fields>();
  const worker = await openWorker(request, task.instructions, (method, params) => {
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
    task.signal.throwIfAborted();
    task.started(threadId);

    const { turn } = await server.call('turn/start', {
      threadId, effort: request.effort, input: [{ type: 'text', text: task.input }],
    });

    if (!isRecord(turn)) {
      throw new Error('Missing worker turn');
    }

    const turnId = field(turn, 'id');
    const deadline = AbortSignal.any([task.signal, AbortSignal.timeout(task.timeout)]);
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
      await server.call('turn/interrupt', { threadId, turnId });

      throw new Error('Worker cancelled or timed out');
    }

    if (completed?.id !== turnId || completed.status !== 'completed' || text.trim() === '') {
      throw new Error('No completed turn with evidence');
    }

    return text.trim();
  } finally {
    await worker.close();
  }
}
