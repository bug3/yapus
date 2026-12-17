import { isUtf8 } from 'node:buffer';
import { createHash, type Hash } from 'node:crypto';
import {
  closeSync, existsSync, lstatSync, openSync, readdirSync, readlinkSync, readSync, realpathSync,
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
  // The real paths of this repository's worktrees, read once when first needed.
  readonly worktrees: { real?: ReadonlySet<string> };
  // The untracked repository whose files are being read, for the refusal.
  readonly repository?: string;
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
// A status of this repository that ignores a submodule's dirty state runs no Git
// inside it, so the stamp's own calls there run neither the monitor command its
// config names nor, when a status rewrites its index, its index hook.
const SUBMODULE_CONFIG = [
  ...QUOTED_PATHS, '-c', 'core.fsmonitor=false', '--no-optional-locks',
] as const;
const GIT_NAME = Buffer.from('.git');
const SLASH = Buffer.from('/');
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
    config: QUOTED_PATHS, worktrees: {},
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
    throw overLimit(walk, step);
  }

  try {
    return runGitWithin(left)([...walk.config, ...args], directory, walk.env);
  } catch (error) {
    // The shared runner reports a timeout as it reports any failure to run.
    if (error instanceof Error && error.message.endsWith('ETIMEDOUT')) {
      throw overLimit(walk, step);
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
    } else if (stat.isDirectory() && entry.state === '?? ') {
      hashUntracked(walk, path);
    } else if (stat.isDirectory()) {
      hashRepository(walk, path);
    } else {
      throw new Error(`Unknown changed path type at ${ String(path) }. Remove or ignore it`);
    }
  }
}

// Git lists an untracked repository or worktree inside the checkout as one
// directory and never reads into it. A repository the person did not make part
// of this one gets no Git run inside it, where its own config could run a
// command, a clean filter among them; its files are read as they are.
function hashUntracked(walk: Walk, listed: Buffer): void {
  const root = listed.subarray(0, listed.at(-1) === SLASH[0] ? -1 : undefined);

  // A worktree of this repository shares its config and holds checks of its own.
  if (isWorktree(walk, root)) {
    walk.hash.update('worktree');

    return;
  }

  walk.hash.update('untracked\0');
  hashFiles({ ...walk, repository: String(root) }, root);
}

function isWorktree(walk: Walk, root: Buffer): boolean {
  // Git writes worktree paths as strings, so one that is not UTF-8 matches none.
  if (!isUtf8(root)) {
    return false;
  }

  walk.worktrees.real ??= new Set(git(walk, walk.project.directory, [
    'worktree', 'list', '--porcelain',
  ]).split('\n').filter((line) => line.startsWith('worktree '))
    .map((line) => line.slice('worktree '.length))
    .filter((path) => existsSync(path))
    .map((path) => realpathSync(path)));

  return walk.worktrees.real.has(realpathSync(String(root)));
}

// Each path, its kind and its contents, in byte order, with every .git left out.
// A socket or a pipe counts by its mode alone, as Git leaves it out.
function hashFiles(walk: Walk, directory: Buffer): void {
  const names = readdirSync(directory, { encoding: 'buffer' })
    .filter((name) => !name.equals(GIT_NAME))
    .sort((left, right) => Buffer.compare(left, right));

  for (const name of names) {
    const path = Buffer.concat([directory, SLASH, name]);

    checkTime(walk, String(path));
    const stat = lstatSync(path, { throwIfNoEntry: false });

    walk.hash.update(path).update('\0');

    if (stat === undefined) {
      walk.hash.update('deleted\0');
    } else if (stat.isDirectory()) {
      walk.hash.update('directory\0');
      hashFiles(walk, path);
    } else if (stat.isSymbolicLink()) {
      walk.hash.update('link\0').update(readlinkSync(path, { encoding: 'buffer' })).update('\0');
    } else if (stat.isFile()) {
      walk.hash.update(`file\0${ JSON.stringify([stat.mode, stat.size]) }`);
      hashFile(walk, path);
    } else {
      walk.hash.update(`other\0${ String(stat.mode) }\0`);
    }
  }
}

// Git lists a tracked submodule or embedded repository as one directory and
// never reads into it. The person made it part of this repository, so Git runs
// inside it.
function hashRepository(walk: Walk, bytes: Buffer): void {
  const path = String(bytes);

  // Git takes its working directory as a string.
  if (!isUtf8(bytes)) {
    throw new Error(`Nested repository path is not UTF-8 at ${ path }. Rename it`);
  }

  const submodule = { ...walk, config: SUBMODULE_CONFIG };
  const [top = ''] = git(submodule, path, [
    'rev-parse', '--path-format=absolute', '--show-toplevel',
  ]).trimEnd().split('\n');

  if (top === '' || realpathSync(top) !== realpathSync(path)) {
    throw new Error(`Unknown changed directory at ${ path }. Recheck nested repositories`);
  }

  // A repository on an unborn branch holds only untracked files.
  const { index, changed, lines } = readTree(submodule, path);

  walk.hash.update(JSON.stringify([head(submodule, path), index, lines]));
  hashChanged(submodule, path, changed);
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
    throw overLimit(walk, at);
  }
}

function overLimit(walk: Walk, at: string): Error {
  const seconds = String(STAMP_LIMIT_MS / 1000);

  if (walk.repository !== undefined) {
    return new Error(`Tree stamp incomplete after ${ seconds } s in the untracked repository `
      + `${ walk.repository }. `
      + 'Ignore it, add it as a submodule or move it out of the checkout, then retry');
  }

  return new Error(`Tree stamp incomplete after ${ seconds } s, at ${ at }. `
    + 'Ignore or commit large or generated files, then retry');
}
