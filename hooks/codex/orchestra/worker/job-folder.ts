import {
  lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync,
  symlinkSync,
} from 'node:fs';
import { basename, join, relative } from 'node:path';
import { getFirstLine } from '../../../shared/get-first-line.ts';
import { runGitWithin, withoutGitVariables } from '../../../shared/git/run-git.ts';
import { projectIdentity } from '../../../shared/history/project-identity.ts';
import { isSafeId } from '../../../shared/is-safe-id.ts';

// A clone, a checkout, a fetch or a hash of many files can pass Git's usual 5000 ms.
const GIT_TIMEOUT_MS = 60000;
const HASH_BATCH = 200;
const REF_PREFIX = 'refs/yapus/jobs/';
const IDENTITY = ['user.name', 'user.email'] as const;
// Git counts a file executable by its owner's bit alone.
const EXECUTABLE = 0o100;
// The reflog lines of HEAD the setup writes: the clone's and the checkout's.
const SETUP_HEAD_LINES = 2;
// The message of the one line the setup writes in each other reflog.
const SETUP_LINE = /^[^\t]*\t(?:clone: |branch: Created from )/;
// The main side's own hooks off for each command it runs: Git finds no hook under a file.
const SILENT = ['-c', 'core.hooksPath=/dev/null'] as const;
const PATHS = ['--no-ext-diff', '--no-textconv', '--no-renames', '--ignore-submodules=none',
  '--name-only', '-z'] as const;

export interface Folder {
  readonly root: string;
  readonly tree: string;
  readonly git: string;
  readonly tmp: string;
  readonly base: string;
  readonly branch: string;
  // The ref the main checkout stood on at the start, empty on a detached HEAD; a job
  // recorded before orchestra kept it has none.
  readonly onto?: string;
}

export type Opened = { readonly kind: 'opened'; readonly folder: Folder }
  | { readonly kind: 'refused'; readonly reason: string };

// Read in the main repository after the fetch of the job's branch.
export interface Landing {
  readonly ref: string;
  readonly head: string;
  readonly commits: readonly string[];
  readonly replay: { readonly paths: readonly string[] } | { readonly reason: string };
  // Authorship compares the staged change with the final tree, even after a revert.
  readonly paths: readonly string[];
  readonly left: readonly string[];
  readonly staged?: readonly string[];
  readonly untracked?: readonly string[];
}

interface Where {
  readonly initial: string;
  readonly env: NodeJS.ProcessEnv;
  readonly directory: string;
  readonly job: string;
  readonly role: string;
  readonly base?: string;
}

type Git = (args: readonly string[], index?: string) => string;

interface Main {
  readonly git: Git;
  readonly top: string;
}

// Runs git in the main repository's checkout, where its own config is the person's;
// never in a job folder after its worker started, since the worker writes that config.
function mainGit(initial: string, env: NodeJS.ProcessEnv): Main {
  const project = projectIdentity(initial, env);

  if (!project.git) {
    throw new Error('No Git repository in the main checkout');
  }

  const git: Git = (args, indexFile) => {
    const run = runGitWithin(GIT_TIMEOUT_MS, (source) => ({
      ...withoutGitVariables(source),
      ...indexFile === undefined ? {} : { GIT_INDEX_FILE: indexFile },
    }));
    const read = run(args, project.directory, env);

    // The command's name, past the options -c and -C and their values.
    const verb = args.find((arg, index) => !arg.startsWith('-')
      && !['-c', '-C'].includes(args[index - 1] ?? '')) ?? '';

    if (read.status !== 0) {
      throw new Error(`git ${ verb } failed: ${ getFirstLine(read.stderr) }`);
    }

    if (read.invalidUtf8 === true) {
      throw new Error(`git ${ verb } returned invalid UTF-8`);
    }

    return read.stdout;
  };

  return { git, top: project.directory };
}

// The real path of a job's folder: <directory>/workers/<job>, the workers folder made.
export function jobFolder(directory: string, job: string): string {
  const path = join(directory, 'workers');

  mkdirSync(path, { recursive: true, mode: 0o700 });

  return join(realpathSync(path), job);
}

// A clone of the main repository sharing its objects, its branch at the base, the main
// checkout's identity and hooks in its config and the main checkout's node_modules linked.
export function openFolder(where: Where): Opened {
  const { initial, env, directory, job, role } = where;

  if (!isSafeId(job) || !/^[a-z][a-z-]*$/.test(role)) {
    throw new Error('Invalid job id or role');
  }

  let main: Main;

  try {
    main = mainGit(initial, env);
  } catch (error) {
    return { kind: 'refused', reason: getFirstLine(error) };
  }

  const { git, top } = main;
  const wanted = where.base ?? 'HEAD';
  let base: string;

  try {
    base = git(['rev-parse', '--verify', '--end-of-options', `${ wanted }^{commit}`]).trim();
  } catch {
    return { kind: 'refused', reason: `The base ${ wanted } is not a commit` };
  }

  const root = jobFolder(directory, job);
  // It exits 1 on a detached HEAD.
  const onto = runGitWithin(GIT_TIMEOUT_MS)(['symbolic-ref', '--quiet', 'HEAD'], top, env);
  const folder: Folder = {
    root, tree: join(root, 'tree'), git: join(root, 'git'), tmp: join(root, 'tmp'), base,
    branch: `yapus/${ role }/${ job }`, onto: onto.status === 0 ? onto.stdout.trim() : '',
  };

  try {
    mkdirSync(root, { mode: 0o700 });
  } catch (error) {
    return { kind: 'refused', reason: `Cannot make the job folder: ${ getFirstLine(error) }` };
  }

  try {
    const common = git(['rev-parse', '--path-format=absolute', '--git-common-dir']).trim();
    const hooks = git(['rev-parse', '--path-format=absolute', '--git-path', 'hooks']).trim();
    const config = join(folder.git, 'config');

    mkdirSync(folder.tmp, { mode: 0o700 });
    // Reflogs as files, which hasHistory reads, whatever ref format the person's config names.
    git([...SILENT, '-c', 'init.defaultRefFormat=files', 'clone', '--quiet', '--shared',
      '--no-checkout', '--template=', '--separate-git-dir', folder.git, '--', common,
      folder.tree]);

    for (const key of IDENTITY) {
      const read = runGitWithin(GIT_TIMEOUT_MS)(['config', '--get', key], top, env);

      if (read.status === 0) {
        git(['config', '--file', config, key, read.stdout.trim()]);
      }
    }

    git(['config', '--file', config, 'core.hooksPath', hooks]);
    git(['config', '--file', config, 'core.logAllRefUpdates', 'true']);
    // The only command with the job folder as its repository, before its worker starts.
    git([...SILENT, '-C', folder.tree, 'checkout', '--quiet', '-b', folder.branch, base]);

    if (leftovers(folder, main, base).left.length > 0) {
      throw new Error('Checkout transformed files from the base');
    }

    const modules = join(top, 'node_modules');

    if (lstatSync(modules, { throwIfNoEntry: false })?.isDirectory() === true
      && lstatSync(join(folder.tree, 'node_modules'), { throwIfNoEntry: false }) === undefined) {
      symlinkSync(modules, join(folder.tree, 'node_modules'));
    }
  } catch (error) {
    rmSync(root, { recursive: true, force: true });

    return { kind: 'refused', reason: `Cannot make the job folder: ${ getFirstLine(error) }` };
  }

  return { kind: 'opened', folder };
}

interface Entry {
  readonly mode: string;
  readonly object: string;
}

// The fetched commit's files by path, as ls-tree lists them.
function listTree(git: Git, head: string): Map<string, Entry> {
  const entries = new Map<string, Entry>();

  for (const row of git(['ls-tree', '-r', '-z', '--full-tree', head]).split('\0')) {
    const match = /^(\d{6}) \w+ ([0-9a-f]+)\t(.*)$/s.exec(row);

    if (match !== null) {
      entries.set(match[3] ?? '', { mode: match[1] ?? '', object: match[2] ?? '' });
    }
  }

  return entries;
}

// The paths of the index or tree that differ from the fetched commit: a file changed, added or
// removed, a mode changed, a symlink retargeted. Symlinks are not followed, the tree's
// .git file and the node_modules link the folder was given are skipped, and every hash
// is Git's in the main repository with no filter.
function leftovers(
  folder: Folder, main: Main, head: string,
): Pick<Landing, 'left' | 'staged' | 'untracked'> {
  const { git, top } = main;
  const staged = changedPaths((args) => git(args, join(folder.git, 'index')),
    [...SILENT, '-c', 'core.fsmonitor=false', 'diff-index', '--cached'], [head]);
  const committed = listTree(git, head);
  const left = new Set(staged);
  const files: string[] = [];
  const seen = new Set<string>();
  const given = join(top, 'node_modules');

  const walk = (path: string) => {
    for (const entry of readdirSync(path, { withFileTypes: true })) {
      const full = join(path, entry.name);
      const name = relative(folder.tree, full);
      const known = committed.get(name);

      if ((path === folder.tree && entry.name === '.git')
        || (name === 'node_modules' && known === undefined && entry.isSymbolicLink()
          && readlinkSync(full) === given)) {
        continue;
      }

      seen.add(name);

      if (entry.isDirectory()) {
        if (known === undefined) {
          walk(full);
        } else if (known.mode !== '160000') {
          left.add(name);
          walk(full);
        } else if (readdirSync(full).length > 0) {
          left.add(name);
        }
      } else if (entry.isSymbolicLink()) {
        if (known?.mode !== '120000'
          || git(['cat-file', 'blob', known.object]) !== readlinkSync(full)) {
          left.add(name);
        }
      } else if (entry.isFile() && known !== undefined) {
        const isExecutable = (lstatSync(full).mode & EXECUTABLE) !== 0;

        if (known.mode !== (isExecutable ? '100755' : '100644')) {
          left.add(name);
        } else {
          files.push(name);
        }
      } else {
        left.add(name);
      }
    }
  };

  walk(folder.tree);

  for (let start = 0; start < files.length; start += HASH_BATCH) {
    const batch = files.slice(start, start + HASH_BATCH);
    const hashes = git(['hash-object', '--no-filters', '--',
      ...batch.map((name) => join(folder.tree, name))]).trim().split('\n');

    batch.forEach((name, index) => {
      if (hashes[index] !== committed.get(name)?.object) {
        left.add(name);
      }
    });
  }

  for (const name of committed.keys()) {
    if (!seen.has(name)) {
      left.add(name);
    }
  }

  const paths = [...left].sort();
  const indexed = new Set(staged);
  const untracked = paths.filter((path) => !committed.has(path) && !indexed.has(path));

  return { left: paths, ...staged.length > 0 ? { staged } : {},
    ...untracked.length > 0 ? { untracked } : {} };
}

function changedPaths(
  git: Git, command: readonly string[], revisions: readonly string[],
): string[] {
  return git([...command, ...PATHS, ...revisions, '--']).split('\0').filter((path) => path !== '');
}

// With merges excluded, the first parent of the oldest commit must be the base.
function readRange(
  git: Git, base: string, head: string,
): Pick<Landing, 'commits' | 'paths' | 'replay'> {
  const range = `${ base }..${ head }`;
  const history = git(['rev-list', '--reverse', '--parents', range, '--'])
    .trim().split('\n').filter((line) => line !== '').map((line) => line.split(' '));
  const commits = history.map(([commit]) => commit ?? '');
  const paths = changedPaths(git, ['diff'], [base, head]);
  const merge = history.find(([, , secondParent]) => secondParent !== undefined)?.[0];

  if (merge !== undefined) {
    return { commits, paths, replay: { reason: `Cannot replay merge commit ${ merge }` } };
  }

  if (head !== base && history[0]?.[1] !== base) {
    const reason = `Head ${ head } does not descend from ${ base }`;

    return { commits, paths, replay: { reason } };
  }

  const touched = commits.length > 1
    ? [...new Set(changedPaths(git, ['log', '--format=', '--no-show-signature'], [range]))]
    : paths;

  return { commits, paths, replay: { paths: touched } };
}

// Fetches the job's branch from its git folder into the main repository and reads there:
// Git never runs with the job folder as its repository, whose config the worker controls.
// The job is the folder's name, as openFolder made it.
export function landFolder(folder: Folder, initial: string, env: NodeJS.ProcessEnv): Landing {
  const job = basename(folder.root);

  if (!isSafeId(job)) {
    throw new Error('Invalid job id');
  }

  const main = mainGit(initial, env);
  const { git } = main;
  const ref = `${ REF_PREFIX }${ job }`;

  // The branch and base openFolder recorded, never a name read from the job folder.
  if (!new RegExp(`^yapus/[a-z][a-z-]*/${ job }$`).test(folder.branch)
    || !/^[0-9a-f]{40,64}$/.test(folder.base)) {
    throw new Error('Invalid job branch or base');
  }

  // One recorded branch into the one job ref, the job's git folder named only as the
  // source; object checks refuse a planted object instead of storing it, and no automatic
  // maintenance runs in the main repository while its hooks are off.
  git([...SILENT, '-c', 'fetch.fsckObjects=true', 'fetch', '--quiet', '--no-recurse-submodules',
    '--no-tags', '--no-write-fetch-head', '--no-auto-maintenance', '--', folder.git,
    `+refs/heads/${ folder.branch }:${ ref }`]);

  const head = git(['rev-parse', '--verify', '--end-of-options', `${ ref }^{commit}`]).trim();

  return { ref, head, ...readRange(git, folder.base, head), ...leftovers(folder, main, head) };
}

function readLines(path: string): string[] {
  return readFileSync(path, 'utf8').split('\n').filter((line) => line !== '');
}

// Whether the job's git folder shows work beyond its branch, such as a stash, a commit
// on another branch or a linked worktree, read from its files: a worktrees folder, HEAD's
// reflog holding more than the setup's lines, another reflog holding a line the setup did
// not write, or a reflog or its folder missing or no file.
function hasHistory(folder: Folder): boolean {
  const head = join(folder.git, 'logs', 'HEAD');
  const refs = join(folder.git, 'logs', 'refs');

  if (lstatSync(join(folder.git, 'worktrees'), { throwIfNoEntry: false }) !== undefined
    || lstatSync(head, { throwIfNoEntry: false })?.isFile() !== true
    || lstatSync(refs, { throwIfNoEntry: false })?.isDirectory() !== true
    || readLines(head).length > SETUP_HEAD_LINES) {
    return true;
  }

  return readdirSync(refs, { withFileTypes: true, recursive: true }).some((entry) => {
    if (entry.isDirectory()) {
      return false;
    }

    const lines = entry.isFile() ? readLines(join(entry.parentPath, entry.name)) : [];

    return lines.length !== 1 || !SETUP_LINE.test(lines[0] ?? '');
  });
}

interface Owner {
  readonly directory: string;
  readonly initial: string;
  readonly env: NodeJS.ProcessEnv;
}

// Removes a job's folder and ref only when the job left nothing: no commit over the base,
// a tree and index equal to it and no reflog line beyond the setup's. Without a landing it
// reads one first. The real path must name the job directly under <directory>/workers.
export function removeFolder(folder: Folder, landing: Landing | undefined, owner: Owner): void {
  const { directory, initial, env } = owner;
  const job = basename(folder.root);

  if (!isSafeId(job) || realpathSync(folder.root) !== jobFolder(directory, job)) {
    throw new Error(`Refusing to remove ${ folder.root }, which is no job folder`);
  }

  const read = landing ?? landFolder(folder, initial, env);

  if (read.commits.length > 0 || read.left.length > 0 || read.head !== folder.base
    || hasHistory(folder)) {
    return;
  }

  const { git } = mainGit(initial, env);

  git([...SILENT, 'update-ref', '-d', `${ REF_PREFIX }${ job }`]);
  rmSync(jobFolder(directory, job), { recursive: true, force: true });
}
