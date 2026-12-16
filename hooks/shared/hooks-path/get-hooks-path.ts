import { existsSync } from 'node:fs';
import { join } from 'node:path';

export function portableDirectory(home: string): string {
  return join(home, '.yapus', 'ordo');
}

// A Claude-first installation retains its hook chain. A later Claude install
// adds its rules to a Codex-first machine without selecting a second chain.
export function getHooksPath(home: string): string {
  const legacy = join(home, '.claude', 'yapus', 'ordo', 'hooks', 'git');
  const portable = portableDirectory(home);

  if (!existsSync(join(portable, 'version'))) {
    return legacy;
  }

  if (existsSync(legacy)) {
    throw new Error('Two Yapus Git hook directories. Resolve the conflicting installations');
  }

  return join(portable, 'hooks', 'git');
}
