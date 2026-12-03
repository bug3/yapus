import { existsSync, readdirSync, realpathSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { runGit } from '../../../../shared/git/run-git.ts';
import { isSafeId } from '../../../../shared/is-safe-id.ts';
import type { Target } from '../../settings/get-target.ts';
import { getRunStatePath } from '../state/get-run-state-path.ts';
import { readRunState } from '../state/read-run-state.ts';

// The start's request: the environment git runs in, and its ISO time.
export interface ConflictRequest {
  readonly env: NodeJS.ProcessEnv;
  readonly time: string;
}

// Why a run cannot start in the session and project, or undefined when it
// can: the session has an active run or an unreadable run state, or another
// session's active run lies in the same repository, whose refs the two runs'
// restore points and undos would share. A run is active until its state
// holds endedAt; another session's run past its deadline at the request's
// time is not, so a run whose session died blocks the repository only until
// its deadline.
export function getRunConflict(
  target: Target,
  projectRoot: string,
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

  const repository = getRepository(projectRoot, env);
  const other = listSessionIds(dataDir, sessionId)
    .filter((id) => id !== sessionId)
    .find((id) => {
      const read = readRunState(dataDir, id);

      if (read.kind !== 'run' || read.state.endedAt !== undefined
        || Date.parse(time) > Date.parse(read.state.deadline)) {
        return false;
      }

      const otherRoot = read.state.projectRoot;

      return otherRoot === projectRoot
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
function getRepository(projectRoot: string, env: NodeJS.ProcessEnv): string | undefined {
  if (!existsSync(projectRoot)) {
    return undefined;
  }

  const run = runGit(['rev-parse', '--git-common-dir'], projectRoot, env);

  return run.status === 0 ? realpathSync(resolve(projectRoot, run.stdout.trim())) : undefined;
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
