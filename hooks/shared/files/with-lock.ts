import { mkdirSync, rmdirSync } from 'node:fs';
import { join } from 'node:path';

const LOCK_WAIT_MS = 2000;

// Only synchronous disk work belongs here. Never infer a dead owner from mtime.
// Waits up to waitMs for a held lock, then throws.
export function withLock<T>(directory: string, change: () => T, waitMs = LOCK_WAIT_MS): T {
  const lock = join(directory, 'write.lock');
  const deadline = performance.now() + waitMs;
  const signal = new Int32Array(new SharedArrayBuffer(4));

  mkdirSync(directory, { recursive: true, mode: 0o700 });

  for (;;) {
    try {
      mkdirSync(lock, { mode: 0o700 });
      break;
    } catch (error) {
      if (!(error instanceof Error) || !('code' in error) || error.code !== 'EEXIST') {
        throw error;
      }

      if (performance.now() >= deadline) {
        throw new Error(`Busy or abandoned lock at ${ lock }. Verify the writer before recovery`,
          { cause: error });
      }

      Atomics.wait(signal, 0, 0, 8);
    }
  }

  try {
    return change();
  } finally {
    rmdirSync(lock);
  }
}
