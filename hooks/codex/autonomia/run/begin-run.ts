import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { projectIdentity } from '../../../shared/history/project-identity.ts';
import { treeStamp } from '../../../shared/history/tree-stamp.ts';
import { type Host, type Handover, checkHost } from '../guard/check-host.ts';
import { checkProject } from '../guard/check-project.ts';
import { location, type Target } from '../undo/location.ts';
import { saveHandover } from '../undo/undo.ts';
import { saveState, type State } from './save-state.ts';

export function beginRun(target: Target, host: Host, handover: Handover): State {
  const where = location(target);

  checkHost(host, handover, where.root);
  checkProject(where, target);

  if (existsSync(where.directory)) {
    throw new Error('Existing run id. Inspect its status');
  }

  const start = Date.now();
  const marker = join(where.common, 'yapus-codex-afk');
  const stamp = treeStamp(projectIdentity(where.root, target.env), target.env);

  writeFileSync(marker, JSON.stringify({ id: target.id, root: where.root }), {
    flag: 'wx', mode: 0o600,
  });

  try {
    const path = saveHandover(target, handover.backups);
    const state: State = {
      format: 1, id: target.id, root: where.root, repository: where.repository,
      controller: process.pid, start, deadline: start + handover.hours * 3600000,
      allowed: host.paths, handover, phase: 'ready', baseline: stamp.revision,
      revision: 0, point: basename(path), stamp: stamp.digest, results: [], processes: [],
      notes: ['Handover verified. Keep every change inside the declared worktree.'],
    };

    saveState(where.directory, state);

    return state;
  } catch (error) {
    rmSync(marker, { force: true });

    throw error;
  }
}
