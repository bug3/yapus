import { existsSync, readdirSync, realpathSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { activeRun } from '../../../../shared/afk/active-run.ts';
import { runGit } from '../../../../shared/git/run-git.ts';
import { isSafeId } from '../../../../shared/is-safe-id.ts';
import type { Target } from '../../../../shared/settings/get-target.ts';
import { getRunStatePath } from '../../../shared/afk/state/get-run-state-path.ts';
import { readRunState } from '../../../shared/afk/state/read-run-state.ts';

// The start's request: the environment git runs in, and its ISO time.
export interface ConflictRequest {
  readonly env: NodeJS.ProcessEnv;
  readonly time: string;
}

// Why a run cannot start in the session and work root, or undefined when it
// can: the session has an active run or an unreadable run state, or another
// session's active run has its work root in the same repository, whose refs
// the two runs' restore points and undos would share, so a run in a worktree
// and one in the main checkout exclude each other. A run is active until its state
// holds endedAt; another session's run past its deadline at the request's
// time is not, so a run whose session died blocks the repository only until
// its deadline.
export function getRunConflict(
  target: Target,
  workRoot: string,
  request: ConflictRequest,
): string | undefined {
  const { dataDir, sessionId } = target;
  const { env, time } = request;
  const own = readRunState(dataDir, sessionId);

  if (own.kind === 'invalid') {
    return `${ own.path } is not an afk run state; remove it, then type /afk again`;
  }

  if (own.kind === 'run' && own.state.endedAt === undefined) {
    return 'this session has an active /afk run; type /afk off to end it before a new one';
  }

  if (activeRun(workRoot, env)) {
    return 'A Codex AFK run owns this repository. End or recover it before starting here';
  }

  const repository = getRepository(workRoot, env);
  const other = listSessionIds(dataDir, sessionId)
    .filter((id) => id !== sessionId)
    .find((id) => {
      const read = readRunState(dataDir, id);

      if (read.kind !== 'run' || read.state.endedAt !== undefined
        || Date.parse(time) > Date.parse(read.state.deadline)) {
        return false;
      }

      const otherRoot = read.state.workRoot;

      return otherRoot === workRoot
        || (repository !== undefined && getRepository(otherRoot, env) === repository);
    });

  return other === undefined
    ? undefined
    : `the /afk run of session ${ other } is active in this repository; type /afk off in that `
      + 'session first, since two runs would share one restore point';
}

// The real path of the git directory every work tree of the repository
// shares, so a subdirectory, a path through a link and a linked work tree
// all name one repository; undefined for a directory that is gone or holds
// no repository.
function getRepository(workRoot: string, env: NodeJS.ProcessEnv): string | undefined {
  if (!existsSync(workRoot)) {
    return undefined;
  }

  const run = runGit(['rev-parse', '--git-common-dir'], workRoot, env);

  return run.status === 0 ? realpathSync(resolve(workRoot, run.stdout.trim())) : undefined;
}

// The ids of the sessions with a run state file in the directory that holds
// the session's own. An id holds no underscore, so the part of a file name
// before the first underscore is its session.
export function listSessionIds(dataDir: string, sessionId: string): string[] {
  const directory = dirname(getRunStatePath(dataDir, sessionId));

  if (!existsSync(directory)) {
    return [];
  }

  return readdirSync(directory)
    .map((name) => ({ name, id: name.split('_')[0] ?? '' }))
    .filter(({ name, id }) => isSafeId(id) && basename(getRunStatePath(dataDir, id)) === name)
    .map(({ id }) => id);
}
