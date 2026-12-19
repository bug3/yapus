import { realpathSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { getRunName } from '../../../../shared/afk/get-run-directory.ts';
import { activeRun } from '../../../../shared/afk/active-run.ts';
import { isRunIndexed, readRunIndex } from '../../../shared/afk/run-index/read-run-index.ts';
import { getRunStatePath } from '../../../shared/afk/state/get-run-state-path.ts';
import { readRunState } from '../../../shared/afk/state/read-run-state.ts';
import { getGit } from '../../../../shared/afk/restore/get-git.ts';
import {
  listSessionRecords,
  type SessionRecord,
} from '../../../../shared/settings/list-session-records.ts';

const MISSING = 'ENOENT';

export interface UndoAsker {
  // The session that asks for the undo.
  readonly sessionId: string;
  // The run's work root, whose repository the undo resets.
  readonly projectRoot: string;
  // The run directory to undo, and the session that started its run and the
  // run id, as its name gives them.
  readonly runDirectory: string;
  readonly runSessionId: string;
  readonly runId: string;
  // The ISO time of the request, which another session's deadline is
  // compared with.
  readonly time: string;
}

// Why the run may not be undone now: the state of the session that started
// it cannot be read, so whether it is active is not known; no entry of the
// machine's run index names its run directory and run id, since a repository
// someone else prepared could have planted the files the undo reads; or a
// session's state names a run that has not ended, this session's or
// another's, whose work root lies in the repository of the run's work root,
// since an undo resets the whole repository under it. Another session's run
// past its deadline does not refuse, so a run whose session died blocks the
// undo only until its deadline. A repository is matched by the real path of
// its git common dir, so a root below the top, a linked worktree and a path
// through a link all match. Undefined when the undo may go ahead.
export function getActiveRefusal(dataDir: string, asker: UndoAsker): string | undefined {
  const own = readRunState(dataDir, asker.runSessionId);

  if (own.kind === 'invalid') {
    return `the run state ${ own.path } of the session that started `
      + `${ getRunName(asker.runDirectory) } cannot be read; `
      + 'fix or remove it before undoing the run';
  }

  if (!isRunIndexed(readRunIndex(dataDir), asker.runDirectory, asker.runId)) {
    return getNotStartedHereRefusal(getRunName(asker.runDirectory));
  }

  if (activeRun(asker.projectRoot, process.env)) {
    return 'A Codex AFK run owns this repository. End or recover it before undoing';
  }

  const active = listStateSessions(dataDir).flatMap((sessionId) => {
    const read = readRunState(dataDir, sessionId);

    return read.kind === 'run' && read.state.endedAt === undefined
      && (sessionId === asker.sessionId
        || Date.parse(asker.time) <= Date.parse(read.state.deadline))
      ? [{ sessionId, state: read.state }]
      : [];
  });
  const repository = active.length === 0 ? undefined : getRepository(asker.projectRoot);

  for (const { sessionId, state } of active) {
    if (findRepository(state.workRoot) === repository) {
      const name = getRunName(state.runDirectory);

      return sessionId === asker.sessionId
        ? `the run ${ name } is still active in this session; `
          + 'end it with /afk off before undoing a run'
        : `the run ${ name } of this repository is active in session ${ sessionId }; `
          + 'end it there with /afk off before undoing a run';
    }
  }

  return undefined;
}

// Why the run of the run directory name may not be undone when no entry of
// the machine's run index names it.
export function getNotStartedHereRefusal(runDirectoryName: string): string {
  return `no run state of this machine names the run ${ runDirectoryName }; `
    + 'only a run started here can be undone';
}

// The ids of the sessions with a run state file, in name order.
function listStateSessions(dataDir: string): readonly string[] {
  const suffix = basename(getRunStatePath(dataDir, ''));
  let records: SessionRecord[];

  try {
    records = listSessionRecords(dataDir);
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === MISSING) {
      return [];
    }

    throw error;
  }

  return records
    .map(({ name }) => name)
    .filter((name) => name.endsWith(suffix) && name.length > suffix.length)
    .map((name) => name.slice(0, -suffix.length))
    .sort();
}

// The real path of the git common dir of the root; throws when git cannot
// tell it.
function getRepository(projectRoot: string): string {
  const commonDir = getGit(projectRoot)
    .run(['rev-parse', '--path-format=absolute', '--git-common-dir']);

  return realpathSync(resolve(projectRoot, commonDir));
}

// The same, or undefined for a root that is gone or no longer in a repository,
// whose run cannot be in this one.
function findRepository(projectRoot: string): string | undefined {
  try {
    return getRepository(projectRoot);
  } catch {
    return undefined;
  }
}
