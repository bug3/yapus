import { isUtf8 } from 'node:buffer';
import { createHash, type Hash } from 'node:crypto';
import {
  closeSync, lstatSync, openSync, readlinkSync, readSync, realpathSync,
} from 'node:fs';
import { type GitRun, runGitWithin } from '../git/run-git.ts';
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
  readonly deadline: number;
  readonly config: readonly string[];
}

interface Entry {
  readonly state: string;
  readonly path: Buffer;
}

// The whole stamp, Git and hashing, ends within the 10 s limit of the hooks that call it.
const STAMP_LIMIT_MS = 8000;
const CHUNK_BYTES = 1024 * 1024;
// Without -z and with quotePath, Git writes every path as ASCII, quoting in C
// style any path with a byte that is not printable ASCII, so no byte is lost.
const STATUS = ['status', '--porcelain=v1', '--no-renames', '-uall'] as const;
const QUOTED_PATHS = ['-c', 'core.quotePath=true'] as const;
// Git runs the monitor command a repository's own config names, and the index
// hook of its own hooks directory when a status rewrites the index; a nested
// repository's config and hooks are not the project's.
const NESTED_CONFIG = [
  ...QUOTED_PATHS, '-c', 'core.fsmonitor=false', '--no-optional-locks',
] as const;
const ESCAPES: ReadonlyMap<string, number> = new Map([
  ['a', 7], ['b', 8], ['t', 9], ['n', 10], ['v', 11], ['f', 12], ['r', 13], ['"', 34], ['\\', 92],
]);

export function treeStamp(project: Project, env: NodeJS.ProcessEnv): Stamp {
  const { directory } = project;

  if (!project.git) {
    throw new Error(`No Git repository at ${ directory }. `
      + 'Run checks and handoffs in a repository with a commit');
  }

  const walk = {
    project, env, hash: createHash('sha256'), deadline: performance.now() + STAMP_LIMIT_MS,
    config: QUOTED_PATHS,
  };
  const revision = head(walk, directory);

  if (revision === '') {
    throw new Error(`HEAD names no commit at ${ directory }. Make the first commit, then retry`);
  }

  const branch = git(walk, directory, ['rev-parse', '--abbrev-ref', 'HEAD']).trimEnd();
  const { index, changed, lines } = readTree(walk, directory);

  walk.hash.update(JSON.stringify([project.id, directory, branch, revision, index, lines]));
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
  const left = Math.ceil(walk.deadline - performance.now());
  const step = `git ${ args[0] ?? '' } in ${ directory }`;

  if (left <= 0) {
    throw overLimit(step);
  }

  try {
    return runGitWithin(left)([...walk.config, ...args], directory, walk.env);
  } catch (error) {
    // The shared runner reports a timeout as it reports any failure to run.
    if (error instanceof Error && error.message.endsWith('ETIMEDOUT')) {
      throw overLimit(step);
    }

    throw error;
  }
}

function readTree(walk: Walk, directory: string) {
  const index = git(walk, directory, ['ls-files', '--stage', '-z']);
  const changed = git(walk, directory, STATUS)
    .split('\n').filter(Boolean)
    .map((line) => ({ state: line.slice(0, 3), path: unquote(line.slice(3)) }))
    .filter(({ path }) => !/^\.yapus\/(?:sessions|handoffs)\//.test(path.toString('latin1')));
  // Each entry as Git writes it with -z, read as UTF-8, which keeps the digests
  // of stamps written before paths were read quoted.
  const lines = changed.map(({ state, path }) => `${ state }${ path.toString('utf8') }`);

  return { index, changed, lines };
}

// A path as bytes, since one that is not UTF-8 has no string form.
function unquote(field: string): Buffer {
  if (!field.startsWith('"')) {
    return Buffer.from(field);
  }

  return Buffer.concat(field.slice(1, -1).split(/(\\[0-7]{3}|\\.)/s).map((part) => {
    if (!part.startsWith('\\')) {
      return Buffer.from(part);
    }

    const code = part.length === 4 ? Number(`0o${ part.slice(1) }`) : ESCAPES.get(part.slice(1));

    if (code === undefined) {
      throw new Error(`Unknown quoted path ${ field }. Update Git or rename the path`);
    }

    return Buffer.from([code]);
  }));
}

function hashChanged(walk: Walk, directory: string, changed: readonly Entry[]): void {
  for (const entry of changed) {
    const path = Buffer.concat([Buffer.from(`${ directory }/`), entry.path]);

    checkTime(walk, String(path));

    // The line of a path that is not UTF-8 lost bytes when it was read as UTF-8.
    if (!isUtf8(entry.path)) {
      walk.hash.update(entry.path);
    }

    const stat = lstatSync(path, { throwIfNoEntry: false });

    if (stat === undefined) {
      walk.hash.update('deleted');
    } else if (stat.isSymbolicLink()) {
      walk.hash.update(readlinkSync(path, { encoding: 'buffer' }));
    } else if (stat.isFile()) {
      walk.hash.update(JSON.stringify([stat.mode, stat.size]));
      hashFile(walk, path);
    } else if (stat.isDirectory()) {
      hashRepository(walk, path);
    } else {
      throw new Error(`Unknown changed path type at ${ String(path) }. Remove or ignore it`);
    }
  }
}

// Git lists a nested repository, a submodule or a worktree inside the checkout
// as one directory and never reads into it.
function hashRepository(walk: Walk, bytes: Buffer): void {
  const path = String(bytes);

  // Git takes its working directory as a string.
  if (!isUtf8(bytes)) {
    throw new Error(`Nested repository path is not UTF-8 at ${ path }. Rename it`);
  }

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
  const { index, changed, lines } = readTree(nested, path);

  walk.hash.update(JSON.stringify([head(nested, path), index, lines]));
  hashChanged(nested, path, changed);
}

function hashFile(walk: Walk, path: Buffer): void {
  const descriptor = openSync(path, 'r');
  const chunk = Buffer.alloc(CHUNK_BYTES);

  try {
    for (let size = readSync(descriptor, chunk); size > 0; size = readSync(descriptor, chunk)) {
      walk.hash.update(chunk.subarray(0, size));
      checkTime(walk, String(path));
    }
  } finally {
    closeSync(descriptor);
  }
}

function checkTime(walk: Walk, at: string): void {
  if (performance.now() >= walk.deadline) {
    throw overLimit(at);
  }
}

function overLimit(at: string): Error {
  return new Error(`Tree stamp incomplete after ${ String(STAMP_LIMIT_MS / 1000) } s, at ${ at }. `
    + 'Ignore or commit large or generated files, then retry');
}
