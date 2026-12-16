import { execFileSync } from 'node:child_process';
import { existsSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { getDigest } from '../../../hooks/codex/package/get-digest.ts';
import { resolvePlugins, SOURCE } from '../../../hooks/codex/package/resolve-plugins.ts';
import { field, readRecord } from '../../../hooks/shared/files/read-record.ts';
import { unpackTree } from '../fixtures/unpack-tree.ts';

export interface Build {
  readonly name: string;
  readonly version: string;
  readonly digest: string;
}

// Both inputs come from commit objects. A tree predating the Codex builder
// supplies the original version and no Codex package content.
export function packageVersions(temp: string, ref: string): Build[] {
  const checkout = unpackTree(temp, ref);
  const entry = join(checkout, 'hooks/codex/package/main.ts');
  const market = join(checkout, 'market');

  if (existsSync(entry)) {
    symlinkSync(join(SOURCE, 'node_modules'), join(checkout, 'node_modules'));
    execFileSync(process.execPath, [entry, 'build', market], {
      cwd: checkout, encoding: 'utf8', timeout: 30000,
    });
  }

  return resolvePlugins('yapus').flatMap((name) => {
    const old = join(checkout, 'plugins', name, '.claude-plugin/plugin.json');

    if (!existsSync(old)) {
      return [];
    }

    const directory = join(market, 'plugins', name);
    const digest = existsSync(directory) ? getDigest(directory) : '';
    const version = field(readRecord(old), 'version');

    return [{ name, version, digest }];
  });
}

export function withoutBump(previous: readonly Build[], current: readonly Build[]): string[] {
  return current.flatMap(({ name, digest, version }) => {
    const old = previous.find((build) => build.name === name);

    if (old === undefined || old.digest === digest) {
      return [];
    }

    const before = old.version.split('.').map(Number);
    const after = version.split('.').map(Number);
    const changed = after.findIndex((part, i) => part !== before[i]);

    return changed >= 0 && Number(after[changed]) > Number(before[changed]) ? [] : [name];
  });
}
