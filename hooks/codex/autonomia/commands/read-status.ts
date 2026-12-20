import { join } from 'node:path';
import { RUN_FILES } from '../../../shared/afk/get-run-directory.ts';
import { readSessionRun } from '../afk/read-session-run.ts';

export type RunStatus =
  | { readonly phase: 'none' }
  | {
    readonly phase: 'active';
    readonly id: string;
    readonly deadline: string;
    readonly directory: string;
  }
  | {
    readonly phase: 'ended';
    readonly id: string;
    readonly deadline: string;
    readonly directory: string;
    readonly report: string;
  }
  | { readonly phase: 'invalid'; readonly path: string };

// What `$autonomia:afk status` shows for the session's run of Claude Code's
// afk programs in the state directory: its id, deadline and run directory,
// and once it has ended the path of its report; the path of a run state
// that cannot be used. A run state that cannot be read throws.
export function readStatus(stateDir: string, session: string): RunStatus {
  const state = readSessionRun(stateDir, session);

  if (state.kind === 'none' || state.kind === 'invalid') {
    return state.kind === 'none' ? { phase: 'none' } : { phase: 'invalid', path: state.path };
  }

  const { runId: id, deadline, runDirectory: directory } = state.run;

  return state.kind === 'active'
    ? { phase: 'active', id, deadline, directory }
    : { phase: 'ended', id, deadline, directory, report: join(directory, RUN_FILES.report) };
}
