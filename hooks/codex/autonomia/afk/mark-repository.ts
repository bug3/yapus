import { existsSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { isRecord } from '../../../shared/is-record.ts';
import { runGit } from '../../../shared/git/run-git.ts';
import { codexKeys, stateRoot, userData } from '../../../shared/store/layout/machine-store.ts';
import { withMarkerLock } from './afk-places.ts';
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
// naming the owner, under the marker's lock. Never replace another run.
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
    const current = readOwner(marker);

    if (current !== MISSING && !owns(current, owner)) {
      return;
    }

    try {
      writeFileSync(draft, `${ JSON.stringify({ id, root, session, deadline }) }\n`);
      renameSync(draft, marker);
    } finally {
      rmSync(draft, { force: true });
    }
  });
}

type Identity = Pick<RepositoryOwner, 'session' | 'id'>;

function owns(current: RepositoryOwner | undefined, owner: Identity): boolean {
  return current?.session === owner.session && current.id === owner.id;
}

// Remove only the caller's marker. An undo may restore it only if it took it.
export function unmarkRepository(
  workRoot: string,
  env: NodeJS.ProcessEnv,
  owner: Identity,
): boolean {
  const marker = getMarkerPath(workRoot, env);

  return marker !== undefined && withMarkerLock(marker, () => {
    const current = readOwner(marker);

    if (current === MISSING || !owns(current, owner)) {
      return false;
    }

    rmSync(marker);

    return true;
  });
}

// Start and undo may reclaim a stale marker, including one from another profile.
export function clearStaleMarker(workRoot: string, env: NodeJS.ProcessEnv, time: string): void {
  const marker = getMarkerPath(workRoot, env);

  if (marker === undefined) {
    return;
  }

  withMarkerLock(marker, () => {
    const owner = readOwner(marker);

    if (owner !== MISSING && !isLive(owner, env, time)) {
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

// An unreadable profile or state cannot establish that the owner has gone.
function isLive(
  owner: RepositoryOwner | undefined,
  env: NodeJS.ProcessEnv,
  time: string,
): boolean {
  if (owner === undefined || Date.parse(time) > Date.parse(owner.deadline)) {
    return false;
  }

  const home = env.HOME ?? '';
  const keys = codexKeys(env);
  const directory = join(userData(home), 'state', keys.harness);

  try {
    const profiles = readdirSync(directory, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() || entry.isSymbolicLink());

    return profiles.some((entry) => {
      const state = stateRoot(home, { ...keys, profile: entry.name });
      const read = readSessionRun(state, owner.session);

      return read.kind === 'invalid' || (read.kind === 'active' && read.run.runId === owner.id);
    });
  } catch (error) {
    return !(error instanceof Error && 'code' in error && error.code === MISSING);
  }
}
