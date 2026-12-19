import { join } from 'node:path';

// ordo's folder of standards under a Claude Code configuration directory;
// the folder is ordo's own by its path.
export function getRulesDirectory(configDirectory: string): string {
  return join(configDirectory, 'rules', 'yapus', 'ordo');
}
