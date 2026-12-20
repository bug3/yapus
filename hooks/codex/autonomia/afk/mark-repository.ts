import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { isRecord } from '../../../shared/is-record.ts';
import { runGit } from '../../../shared/git/run-git.ts';
import { afkPlaces, withMarkerLock } from './afk-places.ts';
import { readSessionRun } from './read-session-run.ts';

// The file in the git common dir whose presence hooks/shared/afk/active-run.ts
// reads as a Codex run active in the repository.
const MARKER = 'yapus-codex-afk';
const MISSING = 'ENOENT';

// The run a repository marker names: its run id, its work root, its session
// and its ISO deadline.
export interface RepositoryOwner {
  readonly id: string;
  readonly root: string;
  readonly session: string;
  readonly deadline: string;
}

// Writes the repository marker of the work root's git common dir, whole,
// naming the owner, under the marker's lock; a marker that stands is
// replaced. Outside a repository nothing is written.
export function markRepository(
  workRoot: string,
  env: NodeJS.ProcessEnv,
  owner: RepositoryOwner,
): void {
  const marker = getMarkerPath(workRoot, env);

  if (marker === undefined) {
    return;
  }

  const { id, root, session, deadline } = owner;
  const draft = `${ marker }.${ String(process.pid) }`;

  withMarkerLock(marker, () => {
    try {
      writeFileSync(draft, `${ JSON.stringify({ id, root, session, deadline }) }\n`);
      renameSync(draft, marker);
    } finally {
      rmSync(draft, { force: true });
    }
  });
}

// Removes the repository marker of the work root's git common dir under its
// lock.
export function unmarkRepository(workRoot: string, env: NodeJS.ProcessEnv): void {
  const marker = getMarkerPath(workRoot, env);

  if (marker !== undefined) {
    withMarkerLock(marker, () => {
      rmSync(marker, { force: true });
    });
  }
}

// Removes the repository marker of the work root's git common dir under its
// lock when it is stale at the ISO time: past its deadline, naming a run that
// is not its session's active run in the env's state directory (afkPlaces),
// or naming no owner.
export function clearStaleMarker(workRoot: string, env: NodeJS.ProcessEnv, time: string): void {
  const marker = getMarkerPath(workRoot, env);

  if (marker === undefined) {
    return;
  }

  const { stateDir } = afkPlaces(env);

  withMarkerLock(marker, () => {
    const owner = readOwner(marker);

    if (owner !== MISSING && !isLive(owner, stateDir, time)) {
      rmSync(marker, { force: true });
    }
  });
}

// The marker's path in the work root's git common dir, as active-run.ts finds
// it, or undefined outside a repository.
function getMarkerPath(workRoot: string, env: NodeJS.ProcessEnv): string | undefined {
  if (!existsSync(workRoot)) {
    return undefined;
  }

  const common = runGit(['rev-parse', '--git-common-dir'], workRoot, env);

  return common.status === 0
    ? join(resolve(workRoot, common.stdout.trimEnd()), MARKER)
    : undefined;
}

// The owner the marker names, MISSING with no marker, or undefined for a
// marker that names no owner. A marker that cannot be read throws.
function readOwner(marker: string): RepositoryOwner | typeof MISSING | undefined {
  let text: string;

  try {
    text = readFileSync(marker, 'utf8');
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === MISSING) {
      return MISSING;
    }

    throw error;
  }

  const fields = parseJson(text);

  if (!isRecord(fields)) {
    return undefined;
  }

  const { id, root, session, deadline } = fields;

  return typeof id === 'string' && typeof root === 'string' && typeof session === 'string'
    && typeof deadline === 'string' && !Number.isNaN(Date.parse(deadline))
    ? { id, root, session, deadline }
    : undefined;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

// Whether the owner's deadline the ISO time is not past and its session's
// active run in the state directory is the run the owner names, not a later
// one elsewhere; a state that cannot be read holds none.
function isLive(owner: RepositoryOwner | undefined, stateDir: string, time: string): boolean {
  if (owner === undefined || Date.parse(time) > Date.parse(owner.deadline)) {
    return false;
  }

  try {
    const read = readSessionRun(stateDir, owner.session);

    return read.kind === 'active' && read.run.runId === owner.id;
  } catch {
    return false;
  }
}
