import { existsSync, lstatSync, readdirSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { getGit, type Git } from '../../../shared/afk/restore/get-git.ts';
import { projectIdentity } from '../../../shared/history/project-identity.ts';
import { isSafeId } from '../../../shared/is-safe-id.ts';
import { machineStore } from '../../../shared/store/layout/machine-store.ts';

export interface Target {
  readonly cwd: string;
  readonly env: NodeJS.ProcessEnv;
  readonly id: string;
}

export interface Location {
  readonly git: Git;
  readonly root: string;
  readonly home: string;
  readonly repository: string;
  readonly directory: string;
  readonly common: string;
  readonly index: string;
  readonly sharedTimes: ReadonlyMap<string, bigint>;
}

export const SHARED_INDEX = /^sharedindex\.(?:[a-f0-9]{40}|[a-f0-9]{64})$/;

const OPERATIONS = [
  'MERGE_HEAD', 'rebase-merge', 'rebase-apply', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'BISECT_LOG',
  'sequencer', 'index.lock',
] as const;

export function location(target: Target): Location {
  const { cwd, env, id } = target;
  const home = env.HOME ?? '';
  const project = projectIdentity(cwd, env);

  if (!project.git || !isSafeId(id) || !isAbsolute(home) || realpathSync(home) !== home) {
    throw new Error('AFK requires a Git worktree, a private home and a valid run id');
  }

  const root = project.directory;
  const git = getGit(root);
  const part = (name: string) => resolve(root, git.run(['rev-parse', '--git-path', name]));
  const index = part('index');
  const parent = dirname(index);
  // Even ls-files -u refreshes the shared base. Remember times before the first
  // index read, then use only the entry Git identifies for this worktree.
  const sharedTimes = new Map(readdirSync(parent).filter((name) => SHARED_INDEX.test(name))
    .flatMap((name) => {
      const stat = lstatSync(join(parent, name), { bigint: true, throwIfNoEntry: false });

      return stat?.isFile() === true ? [[name, stat.mtimeNs] as const] : [];
    }));

  if (OPERATIONS.some((name) => existsSync(part(name))) || git.run(['ls-files', '-u']) !== '') {
    throw new Error('Finish the current Git operation first');
  }

  const base = machineStore(home);
  const directory = join(base, 'projects', project.id, 'autonomia', id);

  if (directory.startsWith(`${ root }/`)) {
    throw new Error('AFK state must be outside the worktree');
  }

  return {
    git, root, home, directory, repository: project.id, index, sharedTimes, common: project.common,
  };
}
