import { spawnSync } from 'node:child_process';
import { withoutLocalGitVariables } from '../../../shared/git/run-git.ts';
import { excerpt } from '../../../shared/handoff/search-sessions.ts';
import { projectIdentity } from '../../../shared/history/project-identity.ts';
import { treeStamp } from '../../../shared/history/tree-stamp.ts';

// The longest a Claude Code Bash call runs, which this command is one of.
const CHECK_LIMIT_MS = 600000;

// The check a Claude checkpoint records, as Codex records the last check of
// `$orchestra:status run --`: its command, its exit and the tree it checked,
// with the cause of an exit the check did not give.
export interface CheckEvidence {
  readonly command: string;
  readonly exit: number;
  readonly tree: string;
  readonly cause?: string;
}

// Runs the check from the project, its output on this command's stderr, in
// the caller's environment without the GIT_* variables that send Git to
// another repository, index or work tree. A check that passes and changes the
// tree counts as failed, since the tree it passed on is gone, and so does one
// that does not start, passes the limit or ends by a signal; a check that
// fails keeps its own exit.
export function runCheck(
  command: readonly string[],
  caller: { cwd: string; env: NodeJS.ProcessEnv },
): CheckEvidence {
  const [file, ...args] = command;

  if (file === undefined || file.trim() === '') {
    throw new Error('Give a named check after --');
  }

  const { cwd, env } = caller;
  const project = projectIdentity(cwd, env);
  const before = treeStamp(project, env);
  const run = spawnSync(file, args, {
    cwd, env: withoutLocalGitVariables(env), timeout: CHECK_LIMIT_MS, killSignal: 'SIGKILL',
    stdio: ['ignore', 2, 2],
  });
  const after = treeStamp(project, env);
  const isChanged = run.status === 0 && before.digest !== after.digest;
  const ended = run.signal === null ? undefined : `Ended by ${ run.signal }.`;
  const cause = isChanged ? 'The checked tree changed. Run again.' : run.error?.message ?? ended;
  const exit = cause === undefined ? run.status ?? 2 : 2;

  return {
    command: excerpt(command.join(' ')), exit, tree: after.digest,
    ...cause === undefined ? {} : { cause },
  };
}
