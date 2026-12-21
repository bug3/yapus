import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { isSafeId } from '../../../shared/is-safe-id.ts';
import { codexStateRoot } from '../../../shared/store/layout/machine-store.ts';
import { readSessionRun } from './read-session-run.ts';

// The marker Claude Code's afk programs read their state directory from, in
// their plugin data directory, and the lock its writers take beside it, with
// the age and retry of hooks/claude/autonomia/afk/state/with-marker-lock.ts,
// which hooks/codex may not import.
const MARKER = 'afk-active';
const SESSIONS = 'sessions';
const LOCK_SUFFIX = '.lock';
const STALE_LOCK_MS = 10000;
const RETRY_MS = 20;
const EXISTS = 'EEXIST';
const MISSING = 'ENOENT';

// Where a Codex afk run keeps its state: the state directory, which is also
// the programs' plugin data directory, and the marker in it.
export interface AfkPlaces {
  readonly stateDir: string;
  readonly marker: string;
}

// Takes back a marker holdMarker wrote.
export type Release = () => void;

// Codex's state root as both the state directory and the plugin data
// directory, so the marker is <codexStateRoot>/afk-active, where Codex's
// discussion looks for a run, and a session's run state lies at
// sessions/<session>/autonomia/afk.json below it.
export function afkPlaces(env: NodeJS.ProcessEnv): AfkPlaces {
  const stateDir = codexStateRoot(env);

  return { stateDir, marker: join(stateDir, MARKER) };
}

// The environment a Claude Code afk program runs with from a Codex hook: the
// hook's, with the state directory as its plugin data directory and the
// session's initial project directory as its project.
export function programEnv(env: NodeJS.ProcessEnv, initial: string): NodeJS.ProcessEnv {
  return { ...env, CLAUDE_PLUGIN_DATA: afkPlaces(env).stateDir, CLAUDE_PROJECT_DIR: initial };
}

// Writes the marker naming the state directory where none stands, under its
// lock, so a program run meanwhile finds the state directory, and returns
// what takes it back: under the same lock, only a marker this call wrote, and
// only when no session in the state directory holds a run active before its
// deadline at the ISO time, so a run a program started meanwhile keeps it.
// Limit: where two hooks hold it at once while no run is active, the one that
// wrote it takes it back even while the other's program has yet to read it,
// which then refuses as with no marker.
export function holdMarker(places: AfkPlaces, time: string): Release {
  const { stateDir, marker } = places;

  mkdirSync(stateDir, { recursive: true });

  const isPlaced = withMarkerLock(marker, () => placeMarker(places));

  return () => {
    if (isPlaced) {
      withMarkerLock(marker, () => {
        if (!hasActiveRun(stateDir, time)) {
          rmSync(marker, { force: true });
        }
      });
    }
  };
}

// Runs action while no other process reads and changes the marker: a lock
// file beside it, created where none stands and removed after, which a later
// caller waits for and takes over once it is older than STALE_LOCK_MS, the
// lock Claude Code's afk programs take on the same marker. Limit: two callers
// that find it stale in the same moment can both go ahead.
export function withMarkerLock<Result>(marker: string, action: () => Result): Result {
  const lock = `${ marker }${ LOCK_SUFFIX }`;

  takeLock(lock);

  try {
    return action();
  } finally {
    rmSync(lock, { force: true });
  }
}

// Writes the marker where no file stands, whole, through a file beside it
// renamed to its path, since its readers take no lock; tells whether it did.
function placeMarker(places: AfkPlaces): boolean {
  const { stateDir, marker } = places;

  if (existsSync(marker)) {
    return false;
  }

  const draft = `${ marker }.${ String(process.pid) }`;

  try {
    writeFileSync(draft, `${ stateDir }\n`);
    renameSync(draft, marker);
  } finally {
    rmSync(draft, { force: true });
  }

  return true;
}

// Whether a session in the state directory holds a run without an end whose
// deadline the ISO time is not past; a state that cannot be read names none.
export function hasActiveRun(stateDir: string, time: string): boolean {
  return listSessions(stateDir).some((session) => {
    try {
      const read = readSessionRun(stateDir, session);

      return read.kind === 'active' && Date.parse(time) <= Date.parse(read.run.deadline);
    } catch {
      return false;
    }
  });
}

function listSessions(stateDir: string): string[] {
  try {
    return readdirSync(join(stateDir, SESSIONS), { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && isSafeId(entry.name))
      .map((entry) => entry.name);
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === MISSING) {
      return [];
    }

    throw error;
  }
}

function takeLock(lock: string): void {
  for (;;) {
    try {
      closeSync(openSync(lock, 'wx'));

      return;
    } catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === EXISTS)) {
        throw error;
      }
    }

    if (isStale(lock)) {
      rmSync(lock, { force: true });
    } else {
      sleep(RETRY_MS);
    }
  }
}

// Whether the lock is gone or older than STALE_LOCK_MS.
function isStale(lock: string): boolean {
  const stat = statSync(lock, { throwIfNoEntry: false });

  return stat === undefined || Date.now() - stat.mtimeMs > STALE_LOCK_MS;
}

function sleep(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT)), 0, 0, ms);
}
