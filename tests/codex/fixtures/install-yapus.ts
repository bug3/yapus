import { join } from 'node:path';
import { buildCurrent } from '../../../hooks/codex/package/build-market.ts';
import { managePlugins } from '../../../hooks/codex/package/manage-plugins.ts';
import type { Lab } from './make-lab.ts';

export function installYapus(lab: Lab, name = 'yapus'): string {
  const directory = join(lab.root, 'local market');

  buildCurrent(directory);
  managePlugins(lab, { action: 'install', name, directory });

  return directory;
}
