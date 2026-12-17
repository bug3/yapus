import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { basename, dirname } from 'node:path';
import { runGit } from '../git/run-git.ts';

export interface Project {
  readonly id: string;
  readonly directory: string;
  readonly primary: string;
  readonly common: string;
  readonly git: boolean;
}

export function projectIdentity(directory: string, env: NodeJS.ProcessEnv): Project {
  const read = runGit([
    'rev-parse', '--path-format=absolute', '--show-toplevel', '--git-common-dir',
  ], directory, env);
  const [worktree, shared] = read.stdout.trimEnd().split('\n');
  const isGit = read.status === 0 && worktree !== undefined && shared !== undefined;
  const root = realpathSync(isGit ? worktree : directory);
  const common = isGit ? realpathSync(shared) : root;
  const primary = isGit && basename(common) === '.git' ? dirname(common) : root;
  const id = createHash('sha256').update(common).digest('hex');

  return { id, directory: root, primary, common, git: isGit };
}
