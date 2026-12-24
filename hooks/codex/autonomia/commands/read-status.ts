import { join } from 'node:path';
import { RUN_FILES } from '../../../shared/afk/get-run-directory.ts';
import { readWait, type Wait } from '../../../shared/afk/read-wait.ts';
import { readSessionRun } from '../afk/read-session-run.ts';

export type RunStatus =
  | { readonly phase: 'none' }
  | {
    readonly phase: 'active';
    readonly id: string;
    readonly deadline: string;
    readonly directory: string;
  }
  | (Omit<Wait, 'lastRow'> & {
    readonly phase: 'waiting';
    readonly id: string;
    readonly deadline: string;
    readonly directory: string;
    readonly report: string;
    readonly next: string;
  })
  | {
    readonly phase: 'ended';
    readonly id: string;
    readonly deadline: string;
    readonly directory: string;
    readonly report: string;
  }
  | { readonly phase: 'invalid'; readonly path: string };

const NEXT = 'The person types an answer to go on, or $autonomia:afk off to end the run.';

// What `$autonomia:afk status` shows for the session's run of Claude Code's
// afk programs in the state directory: its id, deadline and run directory;
// while it waits for the person, since when, the counts of the last finish
// check, each question with its items, the report and what ends the wait;
// once it has ended the path of its report; the path of a run state that
// cannot be used. A run state that cannot be read throws.
export function readStatus(stateDir: string, session: string): RunStatus {
  const state = readSessionRun(stateDir, session);

  if (state.kind === 'none' || state.kind === 'invalid') {
    return state.kind === 'none' ? { phase: 'none' } : { phase: 'invalid', path: state.path };
  }

  const { runId: id, deadline, runDirectory: directory } = state.run;
  const report = join(directory, RUN_FILES.report);

  if (state.kind === 'ended') {
    return { phase: 'ended', id, deadline, directory, report };
  }

  const wait = readWait(directory);

  if (wait === undefined) {
    return { phase: 'active', id, deadline, directory };
  }

  const { since, passed, held, total, asks } = wait;

  return {
    phase: 'waiting', id, deadline, directory, report,
    since, passed, held, total, asks, next: NEXT,
  };
}
