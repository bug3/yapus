import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, symlinkSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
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
// supplies the original version and no Codex package content. A tree before
// the machine store builds the market into the directory it is given, a later
// one into current/ in it.
export function packageVersions(temp: string, ref: string): Build[] {
  const checkout = unpackTree(temp, ref);
  const entry = join(checkout, 'hooks/codex/package/main.ts');
  const market = join(checkout, 'market');

  if (existsSync(entry)) {
    mkdirSync(join(checkout, 'node_modules'));
    symlinkSync(typescriptPackage(), join(checkout, 'node_modules/typescript'));
    execFileSync(process.execPath, [entry, 'build', market], {
      cwd: checkout, encoding: 'utf8', timeout: 30000,
    });
  }

  return resolvePlugins('yapus').flatMap((name) => {
    const old = join(checkout, 'plugins', name, '.claude-plugin/plugin.json');

    if (!existsSync(old)) {
      return [];
    }

    const directory = [join(market, 'current/plugins', name), join(market, 'plugins', name)]
      .find((path) => existsSync(path)) ?? '';
    const digest = directory === '' ? '' : getDigest(directory);
    const version = field(readRecord(old), 'version');

    return [{ name, version, digest }];
  });
}

// The builder imports TypeScript. Node finds it in this checkout or in a directory above.
function typescriptPackage(): string {
  try {
    return dirname(createRequire(join(SOURCE, 'package.json')).resolve('typescript/package.json'));
  } catch {
    throw new Error(`Missing typescript in or above ${ SOURCE }. Run npm install`);
  }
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
