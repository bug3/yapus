import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, readlinkSync } from 'node:fs';
import { join } from 'node:path';
import { runGit } from '../git/run-git.ts';
import type { Project } from './project-identity.ts';

export interface Stamp {
  readonly revision: string;
  readonly branch: string;
  readonly worktree: string;
  readonly digest: string;
  readonly changed: number;
}

export function treeStamp(project: Project, env: NodeJS.ProcessEnv): Stamp {
  const { directory } = project;
  const git = (args: readonly string[]) => {
    const read = runGit(args, directory, env);

    if (read.status !== 0) {
      throw new Error('Unknown tree state. Verify HEAD and the worktree');
    }

    return read.stdout;
  };
  const revision = git(['rev-parse', '--verify', 'HEAD']).trimEnd();
  const branch = git(['rev-parse', '--abbrev-ref', 'HEAD']).trimEnd();
  const index = git(['ls-files', '--stage', '-z']);
  const changed = git(['status', '--porcelain=v1', '--no-renames', '-z', '-uall'])
    .split('\0').filter(Boolean)
    .filter((line) => !/^.. \.yapus\/(?:sessions|handoffs)\//.test(line));
  const hash = createHash('sha256')
    .update(JSON.stringify([project.id, directory, branch, revision, index, changed]));

  for (const entry of changed) {
    const path = join(directory, entry.slice(3));
    const stat = lstatSync(path, { throwIfNoEntry: false });

    if (stat === undefined) {
      hash.update('deleted');
    } else if (stat.isSymbolicLink()) {
      hash.update(readlinkSync(path));
    } else if (stat.isFile()) {
      hash.update(JSON.stringify([stat.mode, stat.size])).update(readFileSync(path));
    } else {
      throw new Error('Unknown changed path type. Recheck nested repositories');
    }
  }

  return {
    revision, branch, worktree: directory, digest: hash.digest('hex'), changed: changed.length,
  };
}
