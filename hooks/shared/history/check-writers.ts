import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { readRecord } from '../files/read-record.ts';
import { isRecord } from '../is-record.ts';

// An installed writer predating shared storage still resolves its own private
// archive. A copied store must never silently coexist with that writer.
export function checkWriters(config: string, base: string): void {
  const plugins = join(config, 'plugins');
  const registry = join(plugins, 'installed_plugins.json');
  const data = join(plugins, 'data');

  if (existsSync(data) && readdirSync(data).some((name) =>
    name.startsWith('autonomia-') && existsSync(join(data, name, 'afk-active')))) {
    throw new Error('An active AFK marker blocks migration');
  }

  if (existsSync(registry)) {
    const registration = readRecord(registry);

    if (!isRecord(registration.plugins)) {
      throw new Error('Unknown installed writer format');
    }

    for (const [key, copies] of Object.entries(registration.plugins)) {
      if (/^(memento|orchestra|contextus|autonomia)@/.test(key)
        && (!Array.isArray(copies) || !copies.every(isCompatible))) {
        throw new Error(`Incompatible writer ${ key }. Update it and close old sessions`);
      }
    }
  }

  const runtime = join(base, 'runtime/codex');

  if (existsSync(runtime) && readdirSync(runtime).some((name) =>
    ['memento', 'orchestra', 'contextus', 'autonomia'].some((owner) =>
      existsSync(join(runtime, name, owner, 'active.json'))))) {
    throw new Error('Close active sessions and verify any abandoned writer before migrating');
  }
}

function isCompatible(entry: unknown): boolean {
  return isRecord(entry) && typeof entry.version === 'string' && /^1\.1\.\d+$/.test(entry.version);
}
