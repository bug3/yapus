import { readSessionRun, type SessionRunState } from '../../autonomia/afk/read-session-run.ts';

const POLL_MS = 500;
const STOPPED = 'The AFK run ended, changed or reached its deadline';

interface Watch {
  readonly signal: AbortSignal;
  readonly check: () => void;
  readonly close: () => void;
}

// Before sending and publishing, verify the run that admitted this task still owns it.
// The timer also stops a CLI waiting for a response when the person ends the run.
export function watchRun(root: string, session: string, job: {
  readonly signal: AbortSignal; readonly initial: SessionRunState;
}): Watch {
  const { signal, initial } = job;

  if (initial.kind === 'invalid') {
    throw new Error('Check the AFK state before launching Claude');
  }

  const run = initial.kind === 'active' ? initial.run : undefined;
  const controller = new AbortController();
  const combined = AbortSignal.any([signal, controller.signal]);

  function check(): void {
    combined.throwIfAborted();
    const current = readSessionRun(root, session);
    const active = current.kind === 'active' ? current.run : undefined;

    if (current.kind === 'invalid' || active?.runId !== run?.runId
      || active?.deadline !== run?.deadline
      || (active !== undefined && Date.now() >= Date.parse(active.deadline))) {
      throw new Error(STOPPED);
    }
  }

  const timer = run === undefined ? undefined : setTimeout(() => {
    controller.abort(new Error(STOPPED));
  }, Math.max(0, Date.parse(run.deadline) - Date.now()));
  const poll = setInterval(() => {
    try {
      check();
    } catch (error) {
      controller.abort(error);
    }
  }, POLL_MS);

  return {
    signal: combined, check, close() {
      clearTimeout(timer);
      clearInterval(poll);
    },
  };
}
