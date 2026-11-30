import { readdirSync, realpathSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { getRunStatePath } from '../state/get-run-state-path.ts';
import { readRunState } from '../state/read-run-state.ts';
import { getGit } from './get-git.ts';

const MISSING = 'ENOENT';

export interface UndoAsker {
  // The session that asks for the undo.
  readonly sessionId: string;
  readonly projectRoot: string;
  // The run directory to undo, and the session that started its run and the
  // run id, as its name gives them.
  readonly runDirectory: string;
  readonly runSessionId: string;
  readonly runId: string;
}

// Why the run may not be undone now: no run state of this machine names its
// run directory and run id, since a repository someone else prepared could
// have planted the files the undo reads; the state of the session that
// started it cannot be read, so whether it is active is not known; or a
// session's state names a run that has not ended, this session's or
// another's, in the project's repository, since an undo resets the whole
// repository under it. A session keeps one state, so a run its session
// followed with another is refused too. A repository is matched by the real
// path of its git common dir, so a project root below the top, a linked
// worktree and a path through a link all match. Undefined when the undo may
// go ahead.
export function getActiveRefusal(dataDir: string, asker: UndoAsker): string | undefined {
  const own = readRunState(dataDir, asker.runSessionId);

  if (own.kind === 'invalid') {
    return `the run state ${ own.path } of the session that started `
      + `${ basename(asker.runDirectory) } cannot be read; `
      + 'fix or remove it before undoing the run';
  }

  if (
    own.kind === 'absent' || own.state.runId !== asker.runId
    || !isSamePath(own.state.runDirectory, asker.runDirectory)
  ) {
    return `no run state of this machine names the run ${ basename(asker.runDirectory) }; `
      + 'only a run started here, and the last of its session, can be undone';
  }

  const active = listStateSessions(dataDir).flatMap((sessionId) => {
    const read = readRunState(dataDir, sessionId);

    return read.kind === 'run' && read.state.endedAt === undefined
      ? [{ sessionId, state: read.state }]
      : [];
  });
  const repository = active.length === 0 ? undefined : getRepository(asker.projectRoot);

  for (const { sessionId, state } of active) {
    if (findRepository(state.projectRoot) === repository) {
      const name = basename(state.runDirectory);

      return sessionId === asker.sessionId
        ? `the run ${ name } is still active in this session; `
          + 'end it with /afk off before undoing a run'
        : `the run ${ name } of this repository is active in session ${ sessionId }; `
          + 'end it there with /afk off before undoing a run';
    }
  }

  return undefined;
}

// Whether the two paths name one directory, links resolved.
function isSamePath(first: string, second: string): boolean {
  try {
    return realpathSync(first) === realpathSync(second);
  } catch {
    return false;
  }
}

// The ids of the sessions with a run state file, in name order.
function listStateSessions(dataDir: string): readonly string[] {
  const probe = getRunStatePath(dataDir, '');
  const suffix = basename(probe);
  let names: string[];

  try {
    names = readdirSync(dirname(probe));
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === MISSING) {
      return [];
    }

    throw error;
  }

  return names
    .filter((name) => name.endsWith(suffix) && name.length > suffix.length)
    .map((name) => name.slice(0, -suffix.length))
    .sort();
}

// The real path of the git common dir of the project root; throws when git
// cannot tell it.
function getRepository(projectRoot: string): string {
  const commonDir = getGit(projectRoot)
    .run(['rev-parse', '--path-format=absolute', '--git-common-dir']);

  return realpathSync(resolve(projectRoot, commonDir));
}

// The same, or undefined for a project root that is gone or no longer in a
// repository, whose run cannot be in this one.
function findRepository(projectRoot: string): string | undefined {
  try {
    return getRepository(projectRoot);
  } catch {
    return undefined;
  }
}
