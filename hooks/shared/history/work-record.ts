import { createHash } from 'node:crypto';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { readRecord } from '../files/read-record.ts';
import { withLock } from '../files/with-lock.ts';
import { writeRecord } from '../files/write-record.ts';
import { isRecord } from '../is-record.ts';
import { isSafeId } from '../is-safe-id.ts';
import type { Stamp } from './tree-stamp.ts';

export interface Session {
  readonly client: 'claude' | 'codex';
  readonly session: string;
}

export interface SourceLine extends Session {
  readonly line: number;
  readonly digest?: string;
}

export interface Checkpoint {
  readonly source: SourceLine;
  readonly references?: readonly SourceLine[];
  readonly task: string;
  readonly decisions: readonly string[];
  readonly summary: string;
  readonly next: string;
  readonly plan?: string;
  readonly planDigest?: string | undefined;
  readonly slice?: string;
  readonly blocked?: string;
  readonly check?: { readonly command: string; readonly exit: number };
}

export interface Work {
  readonly format: 1;
  readonly id: string;
  readonly generation: number;
  readonly released: boolean;
  readonly remaining?: number;
  readonly sessions: readonly Session[];
  readonly point: Checkpoint;
  readonly stamp: Stamp;
  readonly baseline: string;
  readonly processes: readonly number[];
}

export interface Store {
  readonly base: string;
  readonly project: string;
}

export function workDirectory(store: Store): string {
  if (!/^[a-f0-9]{64}$/.test(store.project)) {
    throw new Error('Unknown project');
  }

  return join(store.base, 'user-data', 'projects', store.project, 'work');
}

function pathFor(store: Store, id: string): string {
  if (!isSafeId(id)) {
    throw new Error('Invalid work id');
  }

  return join(workDirectory(store), `${ id }.json`);
}

function isSession(ref: unknown): ref is Session {
  return isRecord(ref) && (ref.client === 'claude' || ref.client === 'codex')
    && isSafeId(ref.session);
}

function isSource(source: unknown): source is SourceLine {
  return isRecord(source) && isSession(source) && Number.isSafeInteger(source.line)
    && (source.digest === undefined || typeof source.digest === 'string');
}

function isWork(work: unknown): work is Work {
  return isRecord(work) && work.format === 1 && isSafeId(work.id)
    && typeof work.generation === 'number' && Number.isSafeInteger(work.generation)
    && typeof work.released === 'boolean' && isRecord(work.point)
    && isSource(work.point.source) && Array.isArray(work.point.decisions)
    && (work.point.references === undefined || (Array.isArray(work.point.references)
      && work.point.references.every(isSource)))
    && typeof work.point.task === 'string' && typeof work.point.summary === 'string'
    && typeof work.point.next === 'string' && isRecord(work.stamp)
    && typeof work.stamp.digest === 'string' && typeof work.stamp.worktree === 'string'
    && typeof work.baseline === 'string' && Array.isArray(work.sessions)
    && work.sessions.length > 0 && work.sessions.every(isSession)
    && Array.isArray(work.processes) && work.processes.every(Number.isSafeInteger)
    && (work.remaining === undefined || (Number.isSafeInteger(work.remaining)
      && typeof work.remaining === 'number' && work.remaining >= 0));
}

export function workRecord(store: Store, id: string): Work {
  const saved = readRecord(pathFor(store, id));

  if (!isWork(saved) || saved.id !== id) {
    throw new Error('Incompatible work record. Verify the owner and checkpoint');
  }

  return saved;
}

export function listWork(store: Store): Work[] {
  const directory = workDirectory(store);

  return existsSync(directory) ? readdirSync(directory).sort()
    .filter((file) => file.endsWith('.json'))
    .map((file) => workRecord(store, file.slice(0, -5))) : [];
}

export function openWork(
  store: Store,
  point: Checkpoint,
  start: { stamp: Stamp; remaining?: number },
): Work {
  const { session, client, line } = point.source;
  const id = createHash('sha256')
    .update(JSON.stringify([store.project, client, session, line, point.task])).digest('hex');
  const path = pathFor(store, id);

  return withLock(workDirectory(store), () => {
    if (existsSync(path)) {
      return workRecord(store, id);
    }

    const work: Work = {
      format: 1, id, generation: 1, released: false, sessions: [{ session, client }],
      point, baseline: start.stamp.revision, processes: [], ...start,
    };

    if (!isWork(work)) {
      throw new Error('Invalid initial checkpoint');
    }

    writeRecord(path, work);

    return work;
  });
}

export function updateWork(
  store: Store,
  owner: Pick<Work, 'id' | 'generation'> & Session,
  change: Partial<Pick<Work, 'released' | 'point' | 'stamp' | 'remaining' | 'processes'>>,
): boolean {
  return withLock(workDirectory(store), () => {
    const current = workRecord(store, owner.id);
    const active = current.sessions.at(-1);

    if (current.released || owner.generation !== current.generation
      || active?.session !== owner.session || active.client !== owner.client
      || (change.remaining !== undefined
        && (current.remaining === undefined || change.remaining > current.remaining))) {
      return false;
    }

    const next = { ...current, ...change };

    if (!isWork(next) || (next.released && current.processes.some(isRunning))) {
      return false;
    }

    writeRecord(pathFor(store, owner.id), next);

    return true;
  });
}

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);

    return true;
  } catch (error) {
    return !(error instanceof Error && 'code' in error && error.code === 'ESRCH');
  }
}

export function claimWork(
  store: Store,
  expected: Pick<Work, 'id' | 'generation'>,
  target: {
    readonly session: Session;
    readonly stamp: Stamp;
    readonly beforeClaim?: ((next: Work) => void) | undefined;
  },
): Work | undefined {
  return withLock(workDirectory(store), () => {
    const current = workRecord(store, expected.id);
    const last = current.sessions.at(-1);

    if (!current.released || current.generation !== expected.generation
      || current.processes.some(isRunning) || target.stamp.worktree !== current.stamp.worktree
      || target.stamp.branch !== current.stamp.branch || !isSession(target.session)
      || (last?.client === target.session.client && last.session === target.session.session)) {
      return undefined;
    }

    const next = {
      ...current, generation: current.generation + 1, released: false, processes: [],
      sessions: [...current.sessions, target.session],
    };

    target.beforeClaim?.(next);
    writeRecord(pathFor(store, expected.id), next);

    return next;
  });
}
