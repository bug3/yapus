import { createHash, type Hash } from 'node:crypto';
import { lstatSync, readFileSync, readlinkSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { type GitRun, runGit } from '../git/run-git.ts';
import type { Project } from './project-identity.ts';

export interface Stamp {
  readonly revision: string;
  readonly branch: string;
  readonly worktree: string;
  readonly digest: string;
  readonly changed: number;
}

interface Walk {
  readonly project: Project;
  readonly env: NodeJS.ProcessEnv;
  readonly hash: Hash;
  readonly config: readonly string[];
}

const STATUS = ['status', '--porcelain=v1', '--no-renames', '-z', '-uall'] as const;
// Git runs the monitor command a repository's own config names, and the index
// hook of its own hooks directory when a status rewrites the index; a nested
// repository's config and hooks are not the project's.
const NESTED_CONFIG = ['-c', 'core.fsmonitor=false', '--no-optional-locks'] as const;

export function treeStamp(project: Project, env: NodeJS.ProcessEnv): Stamp {
  const { directory } = project;

  if (!project.git) {
    throw new Error(`No Git repository at ${ directory }. `
      + 'Run checks and handoffs in a repository with a commit');
  }

  const walk = { project, env, hash: createHash('sha256'), config: [] };
  const revision = head(walk, directory);

  if (revision === '') {
    throw new Error(`HEAD names no commit at ${ directory }. Make the first commit, then retry`);
  }

  const branch = git(walk, directory, ['rev-parse', '--abbrev-ref', 'HEAD']).trimEnd();
  const { index, changed } = readTree(walk, directory);

  walk.hash.update(JSON.stringify([project.id, directory, branch, revision, index, changed]));
  hashChanged(walk, directory, changed);

  return {
    revision, branch, worktree: directory, digest: walk.hash.digest('hex'),
    changed: changed.length,
  };
}

function git(walk: Walk, directory: string, args: readonly string[]): string {
  const read = runIn(walk, directory, args);

  if (read.status !== 0) {
    throw new Error(`Unknown tree state at ${ directory }. Verify HEAD and the worktree`);
  }

  return read.stdout;
}

// An unborn branch reads as no revision.
function head(walk: Walk, directory: string): string {
  return runIn(walk, directory, ['rev-parse', '--verify', '-q', 'HEAD']).stdout.trimEnd();
}

function runIn(walk: Walk, directory: string, args: readonly string[]): GitRun {
  return runGit([...walk.config, ...args], directory, walk.env);
}

function readTree(walk: Walk, directory: string) {
  const index = git(walk, directory, ['ls-files', '--stage', '-z']);
  const changed = git(walk, directory, STATUS)
    .split('\0').filter(Boolean)
    .filter((line) => !/^.. \.yapus\/(?:sessions|handoffs)\//.test(line));

  return { index, changed };
}

function hashChanged(walk: Walk, directory: string, changed: readonly string[]): void {
  for (const entry of changed) {
    const path = join(directory, entry.slice(3));
    const stat = lstatSync(path, { throwIfNoEntry: false });

    if (stat === undefined) {
      walk.hash.update('deleted');
    } else if (stat.isSymbolicLink()) {
      walk.hash.update(readlinkSync(path));
    } else if (stat.isFile()) {
      walk.hash.update(JSON.stringify([stat.mode, stat.size])).update(readFileSync(path));
    } else if (stat.isDirectory()) {
      hashRepository(walk, path);
    } else {
      throw new Error(`Unknown changed path type at ${ path }. Remove or ignore it`);
    }
  }
}

// Git lists a nested repository, a submodule or a worktree inside the checkout
// as one directory and never reads into it.
function hashRepository(walk: Walk, path: string): void {
  const nested = { ...walk, config: NESTED_CONFIG };
  const [top = '', common = ''] = git(nested, path, [
    'rev-parse', '--path-format=absolute', '--show-toplevel', '--git-common-dir',
  ]).trimEnd().split('\n');

  if (top === '' || realpathSync(top) !== realpathSync(path)) {
    throw new Error(`Unknown changed directory at ${ path }. Recheck nested repositories`);
  }

  // A worktree of the same repository holds checks of its own.
  if (realpathSync(common) === walk.project.common) {
    walk.hash.update('worktree');

    return;
  }

  // A nested repository on an unborn branch holds only untracked files.
  const { index, changed } = readTree(nested, path);

  walk.hash.update(JSON.stringify([head(nested, path), index, changed]));
  hashChanged(nested, path, changed);
}
