import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { portableDirectory } from '../hooks-path/get-hooks-path.ts';

export function getExclusionPath(home: string, isPortable = false): string {
  const old = join(home, '.claude', 'yapus', 'ordo', 'excluded.json');
  const current = join(portableDirectory(home), 'excluded.json');

  if (existsSync(old)) {
    if (existsSync(current)) {
      throw new Error('Conflicting Ordo exclusion lists. Resolve their ownership');
    }

    return old;
  }

  return isPortable || existsSync(current) || existsSync(join(portableDirectory(home), 'version'))
    ? current : old;
}
