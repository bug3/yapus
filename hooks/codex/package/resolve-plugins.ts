import { join } from 'node:path';
import { field, readRecord } from '../../shared/files/read-record.ts';

export const SOURCE = join(import.meta.dirname, '../../..');

export interface Plugin {
  readonly name: string;
  readonly version: string;
  readonly dependencies: readonly string[];
}

const marketplace = readRecord(join(SOURCE, '.claude-plugin/marketplace.json'));

function readNames(): string[] {
  if (!Array.isArray(marketplace.plugins)) {
    throw new Error('Missing plugin list');
  }

  return marketplace.plugins.map((entry: unknown) => {
    if (typeof entry !== 'object' || entry === null || !('name' in entry)
      || typeof entry.name !== 'string' || !/^[a-z]+$/.test(entry.name)) {
      throw new Error('Invalid plugin name');
    }

    return entry.name;
  });
}

const names = readNames();

export function plugin(name: string): Plugin {
  if (!names.includes(name)) {
    throw new Error(`unknown plugin ${ name }`);
  }

  const info = readRecord(join(SOURCE, 'plugins', name, '.claude-plugin/plugin.json'));
  const dependencies = info.dependencies ?? [];
  const version = field(info, 'version');

  if (info.name !== name || !/^\d+\.\d+\.\d+$/.test(version) || !Array.isArray(dependencies)
    || !dependencies.every((dependency: unknown) => typeof dependency === 'string')) {
    throw new Error(`Invalid manifest for ${ name }`);
  }

  return { name, version, dependencies };
}

export function resolvePlugins(name: string): string[] {
  const visiting = new Set<string>();
  const ordered = new Set<string>();

  function add(key: string): void {
    if (visiting.has(key)) {
      throw new Error(`Dependency cycle at ${ key }`);
    }

    visiting.add(key);
    plugin(key).dependencies.forEach(add);
    visiting.delete(key);

    if (key !== 'yapus') {
      ordered.add(key);
    }
  }

  add(name);

  return [...ordered];
}
