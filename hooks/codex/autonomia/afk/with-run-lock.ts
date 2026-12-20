import { randomUUID } from 'node:crypto';
import { mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { isSafeId } from '../../../shared/is-safe-id.ts';
import { getSettingPath } from '../../../shared/settings/resolve-setting.ts';

const LOCK = { plugin: 'autonomia', name: 'run.lock' } as const;
const WAIT_MS = 2000;
const RETRY_MS = 20;

// Publish a nonempty directory in one rename. A dead writer's unique file
// can be removed without touching a successor. Never take over by age.
export function withRunLock<T>(stateDir: string, session: string, change: () => T): T {
  if (!isSafeId(session)) {
    throw new Error('Invalid session id');
  }

  const lock = getSettingPath(stateDir, LOCK, session);
  const owner = `${ String(process.pid) }_${ randomUUID() }`;
  const draft = join(dirname(lock), owner);
  const deadline = performance.now() + WAIT_MS;
  const signal = new Int32Array(new SharedArrayBuffer(4));

  mkdirSync(draft, { recursive: true, mode: 0o700 });

  try {
    writeFileSync(join(draft, owner), '');

    while (!acquire(draft, lock)) {
      if (performance.now() >= deadline) {
        throw new Error(`Autonomia run busy at ${ lock }. Retry after the hook ends.`);
      }

      Atomics.wait(signal, 0, 0, RETRY_MS);
    }

    try {
      return change();
    } finally {
      renameSync(lock, draft);
    }
  } finally {
    rmSync(draft, { recursive: true, force: true });
  }
}

function acquire(draft: string, lock: string): boolean {
  try {
    renameSync(draft, lock);

    return true;
  } catch (error) {
    if (!(error instanceof Error && 'code' in error
      && (error.code === 'ENOTEMPTY' || error.code === 'EEXIST'))) {
      throw error;
    }
  }

  let owner: string | undefined;

  try {
    [owner] = readdirSync(lock);
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return false;
    }

    throw error;
  }

  const pid = owner?.match(/^([1-9]\d*)_/u)?.[1];

  if (owner !== undefined && pid !== undefined) {
    try {
      process.kill(Number(pid), 0);
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ESRCH') {
        rmSync(join(lock, owner), { force: true });
      }
    }
  }

  return false;
}
