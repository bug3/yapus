import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

export function getDigest(root: string, omit?: string): string {
  const digest = createHash('sha256');

  for (const path of readdirSync(root, { recursive: true, encoding: 'utf8' }).sort()) {
    const file = join(root, path);
    const entry = lstatSync(file);

    if (entry.isDirectory() || path === omit) {
      continue;
    }

    if (!entry.isFile()) {
      throw new Error(`Non-file in package at ${ path }`);
    }

    digest.update(JSON.stringify([path, entry.mode & 0o111, entry.size]));
    digest.update(readFileSync(file));
  }

  return digest.digest('hex');
}
