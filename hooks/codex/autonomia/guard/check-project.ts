import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { activeRun } from '../../../shared/afk/active-run.ts';
import { readRecord } from '../../../shared/files/read-record.ts';
import { projectIdentity } from '../../../shared/history/project-identity.ts';
import { machineRoot } from '../../../shared/store/layout/machine-store.ts';
import type { Location, Target } from '../undo/location.ts';

export function checkProject(where: Location, target: Target, isUndo = false): void {
  const { root, home } = where;
  const { env } = target;
  const config = env.CLAUDE_CONFIG_DIR ?? join(home, '.claude');
  const stores = new Set([machineRoot(home), join(config, '.yapus')]);

  if (activeRun(root, env) || existsSync(join(where.common, 'yapus-afk-undo.lock'))
    || (!isUndo && existsSync(join(where.common, 'yapus-restore/write.lock')))) {
    throw new Error('Active AFK run or restore in this repository');
  }

  for (const store of stores) {
    const state = join(store, 'state');

    if (!existsSync(state)) {
      continue;
    }

    for (const name of readdirSync(state)) {
      const sessions = join(state, name, 'sessions');

      if (!existsSync(sessions)) {
        continue;
      }

      for (const file of readdirSync(sessions).filter((entry) => entry.endsWith('_afk.json'))) {
        const record = readRecord(join(sessions, file));
        const checkout = record.workRoot ?? record.projectRoot;

        if (record.endedAt === undefined && (typeof checkout !== 'string'
          || !existsSync(checkout) || projectIdentity(checkout, env).id === where.repository)) {
          throw new Error('An active or unresolved Claude AFK run cannot be taken over');
        }
      }
    }
  }
}
