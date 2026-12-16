import { randomUUID } from 'node:crypto';
import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export function writeRecord(path: string, record: unknown): void {
  const next = `${ path }.${ randomUUID() }`;

  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });

  try {
    writeFileSync(next, `${ JSON.stringify(record) }\n`, { mode: 0o600, flag: 'wx' });
    renameSync(next, path);
  } finally {
    rmSync(next, { force: true });
  }
}
