import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readDecisionRows } from '../decisions/read-decision-rows.ts';
import { readRecord } from '../files/read-record.ts';

export const PARTS = ['decisions', 'memory', 'state'] as const;

export interface Inventory {
  readonly files: ReadonlyMap<string, string>;
  readonly decisions: number;
  readonly digest: string;
}

export function inventory(root: string): Inventory {
  const files = new Map<string, string>();
  const digest = createHash('sha256');

  function visit(path: string): void {
    const absolute = join(root, path);
    const stat = lstatSync(absolute, { throwIfNoEntry: false });

    if (stat === undefined) {
      return;
    }

    if (path.endsWith('.lock') || path.endsWith('afk-active') || path.endsWith('writer.pid')) {
      throw new Error('An active writer or AFK marker blocks migration');
    }

    if (stat.isDirectory()) {
      for (const entry of readdirSync(absolute).sort()) {
        visit(join(path, entry));
      }

      return;
    }

    if (!stat.isFile()) {
      throw new Error(`Unsupported link or file in ${ path }`);
    }

    if (path.endsWith('_afk.json') && readRecord(absolute).endedAt === undefined) {
      throw new Error('An active or unknown AFK run blocks migration');
    }

    const hash = createHash('sha256').update(readFileSync(absolute)).digest('hex');

    files.set(path, hash);
    digest.update(JSON.stringify([path, hash]));
  }

  if (existsSync(root) && !lstatSync(root).isDirectory()) {
    throw new Error('The source must be an ordinary directory');
  }

  PARTS.forEach(visit);

  const { rows, unreadable } = readDecisionRows(join(root, 'decisions'));
  const ids = new Set(rows.map((row) => row.id));

  if (unreadable !== 0 || ids.size !== rows.length
    || rows.some((row) => row.id !== `${ row.time.slice(0, 7) }:${ String(row.n) }`)) {
    throw new Error('Unknown decision format or conflicting identifier. Check the original');
  }

  return { files, decisions: rows.length, digest: digest.digest('hex') };
}
