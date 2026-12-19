import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { activeRun } from '../../../shared/afk/active-run.ts';
import { readRecord } from '../../../shared/files/read-record.ts';
import { projectIdentity } from '../../../shared/history/project-identity.ts';
import {
  getSessionsDirectory,
  listSessionRecords,
} from '../../../shared/settings/list-session-records.ts';
import { userData } from '../../../shared/store/layout/machine-store.ts';
import type { Location, Target } from '../undo/location.ts';

export function checkProject(where: Location, target: Target, isUndo = false): void {
  const { root, home } = where;
  const { env } = target;
  // Claude's state of every profile and origin: <profile>/<origin> below it.
  const claudeState = join(userData(home), 'state', 'claude');

  if (activeRun(root, env) || existsSync(join(where.common, 'yapus-afk-undo.lock'))
    || (!isUndo && existsSync(join(where.common, 'yapus-restore/write.lock')))) {
    throw new Error('Active AFK run or restore in this repository');
  }

  for (const dataDir of listStateDirectories(claudeState)) {
    if (!existsSync(getSessionsDirectory(dataDir))) {
      continue;
    }

    for (const { path } of listSessionRecords(dataDir)
      .filter((entry) => entry.plugin === 'autonomia' && entry.name === 'afk.json')) {
      const record = readRecord(path);
      const checkout = record.workRoot ?? record.projectRoot;

      if (record.endedAt === undefined && (typeof checkout !== 'string'
        || !existsSync(checkout) || projectIdentity(checkout, env).id === where.repository)) {
        throw new Error('An active or unresolved Claude AFK run cannot be taken over');
      }
    }
  }
}

// The <profile>/<origin> directories below Claude's state, none when it does
// not exist.
function listStateDirectories(claudeState: string): string[] {
  if (!existsSync(claudeState)) {
    return [];
  }

  return listFolders(claudeState).flatMap((profile) => listFolders(join(claudeState, profile))
    .map((origin) => join(claudeState, profile, origin)));
}

function listFolders(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map(({ name }) => name);
}
