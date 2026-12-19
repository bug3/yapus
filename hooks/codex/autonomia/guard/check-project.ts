import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { activeRun } from '../../../shared/afk/active-run.ts';
import { readRecord } from '../../../shared/files/read-record.ts';
import { projectIdentity } from '../../../shared/history/project-identity.ts';
import {
  getSessionsDirectory,
  listSessionRecords,
} from '../../../shared/settings/list-session-records.ts';
import { harnessHomes } from '../../../shared/store/layout/harness-homes.ts';
import { machineRoot } from '../../../shared/store/layout/machine-store.ts';
import type { Location, Target } from '../undo/location.ts';

export function checkProject(where: Location, target: Target, isUndo = false): void {
  const { root, home } = where;
  const { env } = target;
  const config = harnessHomes(env, home).claude;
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
      const dataDir = join(state, name);

      if (!existsSync(getSessionsDirectory(dataDir))) {
        continue;
      }

      for (const { path } of listSessionRecords(dataDir)
        .filter((entry) => entry.name.endsWith('_afk.json'))) {
        const record = readRecord(path);
        const checkout = record.workRoot ?? record.projectRoot;

        if (record.endedAt === undefined && (typeof checkout !== 'string'
          || !existsSync(checkout) || projectIdentity(checkout, env).id === where.repository)) {
          throw new Error('An active or unresolved Claude AFK run cannot be taken over');
        }
      }
    }
  }
}
