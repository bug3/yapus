import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  statSync,
  utimesSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { RestorePoint } from './record-restore-point.ts';
import { getAfkDirectory } from '../get-run-directory.ts';
import { getGit, type Git } from './get-git.ts';
import { readRefsUnder, type RefCommand, runRefTransaction } from './move-refs.ts';

const RECORDED_REFS = ['refs/heads', 'refs/tags'];
const IGNORE_FILE = '.gitignore';
const IGNORE_FILES = `:(glob)**/${ IGNORE_FILE }`;
const NUL = '\0';
// git cat-file --batch-check's answer for an object it does not have ends
// with this.
const MISSING = ' missing';
const TEMP_PREFIX = 'yapus-undo-';
// The name of a path's stage 0 entry in the index, for git cat-file.
const INDEX_ENTRY = ':0:';
const GIT_DIRECTORY = '.git';
const PARENT = '..';
const BRANCH_PREFIX = 'refs/heads/';
// The lines of a work tree's block in git worktree list --porcelain.
const WORKTREE_LINE = 'worktree ';
const HEAD_LINE = 'HEAD ';
const BRANCH_LINE = 'branch ';
// The HEAD value git worktree list gives a work tree on a branch with no
// commit.
const UNBORN = /^0+$/u;

// A work tree taken off its branch: its path as git lists it and the branch's
// short name.
export interface Detached {
  readonly path: string;
  readonly branch: string;
}

// The ignore rules at a commit: those of its .gitignore files and, of the ones
// it lacks, those that are ignored themselves, which may have stood there
// unseen: the path of each, relative to the repository's top, and the file
// that holds its text. A caller names the ones it holds a copy of.
export interface RulesAt {
  readonly commit: string;
  readonly lost: readonly { readonly path: string; readonly copy: string }[];
  // Whether an undo recorded the state: a file the index holds and the commit
  // lacks then has a copy or did not stand at that time. Limit: one that
  // entered the index after that undo, or that the run made again under a rule
  // that ignores it, is taken for the same.
  readonly isIndexCopied: boolean;
}

// A state to restore: the point git keeps of it, and the ignore rules of its
// time that the point lacks.
export type RestoreTarget = RestorePoint & Partial<Omit<RulesAt, 'commit'>>;

// A work tree with a branch checked out: its path, the commit HEAD is on and
// the branch's ref.
interface Checkout {
  readonly path: string;
  readonly head: string;
  readonly ref: string;
}

// Makes the repository equal to target: every value under refs/heads/ and
// refs/tags/ (a ref target does not hold is deleted), HEAD, the working tree
// and the index. Each step sets values, so taking it again changes nothing. The
// working tree gets target's working tree commit: of the files it lacks,
// those git add -A takes are removed, unless the state's ignore rules may
// have kept them out of the commit, and the rest stay, and so does
// every file under the directory of runs of git's cwd, the work root, as
// written and at its real path, and under runs, the directory of runs the run
// directory lies in, at its real path, each real path when it lies inside the
// work tree, even when an ignore rule no longer covers it. The
// index gets target's index commit. target's names and values must have
// passed getPointRefusal. Another work tree that has a branch checked out
// whose ref is moved or deleted is first detached at its commit, as
// detachWorkTrees does it, and nothing else of it changes; the work trees
// detached are returned.
export function restoreRepository(
  git: Git,
  target: RestoreTarget,
  runs?: string,
): readonly Detached[] {
  const detached = restoreFilesAndRefs(git, target, runs);

  git.run(['read-tree', '--reset', target.index]);
  // Exit 1 names a file that differs from the index: an unstaged change.
  git.read(['update-index', '-q', '--refresh']);

  return detached;
}

// Leave the live index to the caller when it holds an exact physical backup.
export function restoreFilesAndRefs(
  git: Git,
  target: RestoreTarget,
  runs?: string,
): readonly Detached[] {
  const kept = getKeptPaths(git, runs);
  const detached = restoreRefs(git, target.refs);

  restoreHead(git, target);
  restoreWorkingTree(git, target, kept);

  return detached;
}

// The directories of runs the restore keeps, relative to git's cwd: its own
// as written and by its real path, and runs by its real path, each real path
// only when it lies inside the work tree, since git refuses a pathspec outside
// it once refs and HEAD are already restored. A directory of runs that is a
// link inside the work tree has its files kept at its target, which no ignore
// rule may cover.
function getKeptPaths(git: Git, runs: string | undefined): readonly string[] {
  const own = getAfkDirectory(git.cwd);
  const ownPath = relative(git.cwd, own);
  const directories = runs === undefined || resolve(runs) === resolve(own) ? [own] : [own, runs];
  const top = realpathSync(getTopGit(git).cwd);
  const cwd = realpathSync(git.cwd);
  const real = directories
    .filter((directory) => existsSync(directory))
    .map((directory) => realpathSync(directory))
    .filter((directory) => isInside(top, directory))
    .map((directory) => relative(cwd, directory));

  return [...new Set([ownPath, ...real])];
}

// Whether path lies at or below directory, both real.
function isInside(directory: string, path: string): boolean {
  const below = relative(directory, path);

  return below !== PARENT && !below.startsWith(`${ PARENT }${ sep }`) && !isAbsolute(below);
}

// Of the paths, relative to the repository's top, that the commit lacks,
// those the restore of the working tree to the commit removes: the ones git
// add -A takes, tracked in the index or not ignored by the present rules and
// below no link, file or repository nested now, that no rule the state may
// have had ignores either. A file ignored at the handover or now stays.
// The undo leaves out the copies of these files, which the run created.
export function getRemovedByRestore(
  git: Git,
  rules: RulesAt,
  paths: readonly string[],
): ReadonlySet<string> {
  if (paths.length === 0) {
    return new Set();
  }

  const top = getTopGit(git);
  const plain = paths.filter((path) => isBelowPlainDirectories(top.cwd, path));

  if (plain.length === 0) {
    return new Set();
  }

  const ignoredNow = new Set(top.read(['check-ignore', '--no-index', '-z', '--stdin'], {
    input: plain.map((path) => `${ path }${ NUL }`).join(''),
  }).stdout.split(NUL));
  const indexed = top.run(['cat-file', '--batch-check'], {
    input: plain.map((path) => `${ INDEX_ENTRY }${ path }\n`).join(''),
  }).split('\n');
  const { byState } = getIgnoredAt(git, rules, plain);

  return new Set(plain.filter((path, index) =>
    (indexed[index] !== `${ INDEX_ENTRY }${ path }${ MISSING }` || !ignoredNow.has(path))
    && !byState.has(path)));
}

// Whether each directory above path, from top, is a directory that holds no
// .git, or does not exist: git add -A takes no file below a link, and only
// the gitlink of a repository nested in the work tree.
function isBelowPlainDirectories(top: string, path: string): boolean {
  const names = path.split(sep).slice(0, -1);

  return names.every((name, index) => {
    const directory = join(top, ...names.slice(0, index), name);
    const entry = lstatSync(directory, { throwIfNoEntry: false });

    return entry === undefined
      || (entry.isDirectory() && !existsSync(join(directory, GIT_DIRECTORY)));
  });
}

// git in the repository's top, which reads every path relative to it.
function getTopGit(git: Git): Git {
  return getGit(resolve(git.cwd, git.run(['rev-parse', '--show-cdup'])));
}

// Of the paths, relative to the repository's top, the ones the commit's ignore
// rules ignore: its .gitignore files, with the repository's info/exclude and
// core.excludesFile; and those with the ones that a .gitignore the commit
// lacks may have ignored: one of lost, or of getStandingRules where lost has
// none, that is itself ignored, since the commit would hold it otherwise. Such
// a file may have come later, so it only adds paths: its ! lines take none
// away. check-ignore reads the rules in a temporary work tree that holds
// .gitignore files alone, and with an empty index, so a path the present rules
// or index treat otherwise is judged as at the commit. A git command that
// fails throws with git's first line.
function getIgnoredAt(
  git: Git,
  { commit, lost, isIndexCopied }: RulesAt,
  paths: readonly string[],
): IgnoredAt {
  if (paths.length === 0) {
    return { byCommit: new Set(), byState: new Set() };
  }

  const gitDirectory = git.run(['rev-parse', '--absolute-git-dir']);
  const tempDirectory = mkdtempSync(join(tmpdir(), TEMP_PREFIX));
  const workTree = join(tempDirectory, 'tree');
  const rules = getGit(workTree);
  const repository = ['--git-dir', gitDirectory, '--work-tree', workTree];
  const commitIndex = { indexFile: join(tempDirectory, 'index') };

  try {
    mkdirSync(workTree);
    rules.run([...repository, 'read-tree', commit], commitIndex);

    const files = rules.read([...repository, 'ls-files', '-z', '--', IGNORE_FILES], commitIndex);

    if (files.stdout !== '') {
      rules.run([...repository, 'checkout-index', '-z', '--stdin'], {
        ...commitIndex,
        input: files.stdout,
      });
    }

    const check = (asked: readonly string[]): ReadonlySet<string> => new Set(
      asked.length === 0 ? [] : rules.read(
        [...repository, 'check-ignore', '--no-index', '-z', '--stdin'], {
          indexFile: join(tempDirectory, 'empty-index'),
          input: asked.map((path) => `${ path }${ NUL }`).join(''),
        },
      ).stdout.split(NUL).filter((path) => path !== ''),
    );

    const byCommit = check(paths);
    const sources = [lost, getStandingRules(git, paths, isIndexCopied)];
    const asked = [...paths, ...sources.flat().map(({ path }) => path)];
    // What each round finds ignored stays so: the lines of a later round's
    // files, which may be newer than the state, take nothing away.
    let byState = check(asked);

    for (const round of getRounds(sources)) {
      // Not existsSync, which misses a link to nowhere the copy would follow.
      const placed = round.filter(({ path }) =>
        lstatSync(join(workTree, path), { throwIfNoEntry: false }) === undefined);

      for (const { path, copy } of placed) {
        mkdirSync(dirname(join(workTree, path)), { recursive: true });
        copyFileSync(copy, join(workTree, path));
      }

      const ignored = check(placed.map(({ path }) => path));

      for (const { path } of placed) {
        if (!ignored.has(path) && !byState.has(path)) {
          rmSync(join(workTree, path));
        }
      }

      byState = new Set([...byState, ...check(asked)]);
    }

    return { byCommit, byState };
  } finally {
    rmSync(tempDirectory, { recursive: true, force: true });
  }
}

// The paths ignored at a commit's time, by the .gitignore files it holds and
// also by those it may lack.
interface IgnoredAt {
  readonly byCommit: ReadonlySet<string>;
  readonly byState: ReadonlySet<string>;
}

// The rules of the sources in the order they are tried: those of one depth and
// source together, since none of them ignores another, the outer depths first,
// and in each depth the earlier source first.
function getRounds(sources: readonly RulesAt['lost'][]): readonly RulesAt['lost'][] {
  const getDepth = (path: string): number => path.split(sep).length;
  const depths = new Set(sources.flat().map(({ path }) => getDepth(path)));

  return [...depths].toSorted((one, other) => one - other).flatMap((depth) =>
    sources.map((rules) => rules.filter(({ path }) => getDepth(path) === depth)));
}

// The .gitignore files that stand in the directories above the paths, which
// may have stood there at the commit's time, unseen by git; not one the index
// holds when a copy would show that.
function getStandingRules(
  git: Git,
  paths: readonly string[],
  isIndexCopied: boolean,
): RulesAt['lost'] {
  const top = getTopGit(git);
  const tracked = isIndexCopied ? readIndexed(top) : new Set<string>();
  const places = new Set(paths.flatMap((path) => {
    const names = path.split(sep).slice(0, -1);

    return [IGNORE_FILE, ...names.map((name, index) =>
      join(...names.slice(0, index), name, IGNORE_FILE))];
  }));

  return [...places]
    .map((path) => ({ path, copy: join(top.cwd, path) }))
    .filter(({ path, copy }) => !tracked.has(path) && existsSync(copy)
      && lstatSync(copy).isFile());
}

// Every path the index holds, relative to the repository's top.
function readIndexed(top: Git): ReadonlySet<string> {
  return new Set(top.read(['ls-files', '-z']).stdout.split(NUL));
}

// The deletes run in a transaction before the one of the updates, since git
// refuses one transaction that deletes a ref and creates one whose name holds
// the deleted name as a directory, or the reverse (feat/login and
// feat/login/v2). A retry after the first reads the refs again and finishes.
// Before either, the other work trees on a ref of the two are detached, and
// they are returned.
function restoreRefs(git: Git, target: Readonly<Record<string, string>>): readonly Detached[] {
  const present = new Map(RECORDED_REFS.flatMap((prefix) => [...readRefsUnder(git, prefix)]));
  const deletes = [...present]
    .filter(([name]) => !Object.hasOwn(target, name))
    .map(([name, value]): RefCommand => ({ verb: 'delete', name, value }));
  const updates = Object.entries(target)
    .filter(([name, value]) => present.get(name) !== value)
    .map(([name, value]): RefCommand => ({ verb: 'update', name, value }));
  const detached = detachWorkTrees(git, new Set([...deletes, ...updates].map(({ name }) => name)));

  runRefTransaction(git, deletes);
  runRefTransaction(git, updates);

  return detached;
}

// Detaches HEAD, at the commit it is on, in every work tree of git's
// repository other than git's own that has one of the refs checked out, and
// returns those work trees. A ref moved or deleted after it leaves such a
// work tree's commit, index and files as they were; moved under a checkout,
// the ref would show the work tree's files as changes against a commit they
// never came from. git's own work tree is left to restoreHead. Left as it is
// are a work tree on a branch with no commit, which has no commit to stay
// on, and a directory isWorkTreeOf does not take for a work tree of the
// repository. Taken again, it finds none to detach.
function detachWorkTrees(git: Git, refs: ReadonlySet<string>): readonly Detached[] {
  const own = realpathSync(git.run(['rev-parse', '--show-toplevel']));
  const commonDirectory = getCommonDirectory(git);
  const checkouts = readCheckouts(git).filter(({ path, head, ref }) =>
    refs.has(ref)
    && !UNBORN.test(head)
    && isWorkTreeOf(path, commonDirectory)
    && realpathSync(path) !== own);

  for (const { path, head } of checkouts) {
    getGit(path).run(['update-ref', '--no-deref', 'HEAD', head]);
  }

  return checkouts.map(({ path, ref }) => ({ path, branch: ref.slice(BRANCH_PREFIX.length) }));
}

// The real path of the common git directory of git's repository.
function getCommonDirectory(git: Git): string {
  return realpathSync(resolve(git.cwd, git.run(['rev-parse', '--git-common-dir'])));
}

// Whether the directory is a work tree of the repository with the common git
// directory: it exists, git finds a work tree's top at it and that work
// tree's repository is this one. git worktree list goes on naming a
// directory whose .git is gone, where git answers for a repository above it
// or for none, and one made anew, which can hold another repository; a ref
// written from either lands in the wrong repository. A git that fails there
// counts as no work tree.
function isWorkTreeOf(path: string, commonDirectory: string): boolean {
  if (!existsSync(path)) {
    return false;
  }

  const there = getGit(path);

  try {
    return realpathSync(there.run(['rev-parse', '--show-toplevel'])) === realpathSync(path)
      && getCommonDirectory(there) === commonDirectory;
  } catch {
    return false;
  }
}

function readCheckouts(git: Git): readonly Checkout[] {
  return git.run(['worktree', 'list', '--porcelain']).split('\n\n').flatMap((block) => {
    const lines = block.split('\n');
    const readLine = (prefix: string): string | undefined =>
      lines.find((line) => line.startsWith(prefix))?.slice(prefix.length);
    const path = readLine(WORKTREE_LINE);
    const head = readLine(HEAD_LINE);
    const ref = readLine(BRANCH_LINE);

    return path === undefined || head === undefined || ref === undefined
      ? []
      : [{ path, head, ref }];
  });
}

function restoreHead(git: Git, target: RestorePoint): void {
  if (target.branch !== undefined) {
    git.run(['symbolic-ref', 'HEAD', target.branch]);
  } else if (target.head !== undefined) {
    git.run(['update-ref', '--no-deref', 'HEAD', target.head]);
  }
}

// read-tree --reset -u on a temporary index that holds every file git does
// not ignore, so it removes those the commit lacks and writes the others; the
// index starts as a copy of the repository's, so unchanged files are not
// written again. A file the commit lacks that the state's rules may have
// ignored leaves that index first, so it stays: it may have stood there
// unseen. For one the index holds the commit's own rules alone decide when an
// undo recorded the state (isIndexCopied). The copy of the index keeps the
// index's times: with a later time, git takes a file changed in the second the
// index was written as unchanged, and leaves the run's content in place (20 of
// 20 such files, git 2.56).
function restoreWorkingTree(git: Git, target: RestoreTarget, kept: readonly string[]): void {
  const { workingTree: commit, lost = [], isIndexCopied = false } = target;
  const indexPath = resolve(git.cwd, git.run(['rev-parse', '--git-path', 'index']));
  const tempDirectory = mkdtempSync(join(tmpdir(), TEMP_PREFIX));
  const indexFile = join(tempDirectory, 'index');

  try {
    const index = statSync(indexPath, { throwIfNoEntry: false });

    if (index !== undefined) {
      copyFileSync(indexPath, indexFile);
      utimesSync(indexFile, index.atime, index.mtime);
    }

    git.run(['add', '-A'], { indexFile });
    git.run(['rm', '--cached', '-r', '-q', '--ignore-unmatch', '--', ...kept], { indexFile });

    const lacked = git.read([
      'diff',
      '--cached',
      '--no-relative',
      '--no-renames',
      '--name-only',
      '--diff-filter=A',
      '-z',
      commit,
    ], { indexFile }).stdout.split(NUL).filter((path) => path !== '');
    const copied = isIndexCopied ? readIndexed(getTopGit(git)) : new Set<string>();
    const { byCommit, byState } = getIgnoredAt(git, { commit, lost, isIndexCopied }, lacked);
    const ignored = lacked.filter((path) => (copied.has(path) ? byCommit : byState).has(path));

    if (ignored.length > 0) {
      getTopGit(git).run(['update-index', '--force-remove', '-z', '--stdin'], {
        indexFile,
        input: ignored.map((path) => `${ path }${ NUL }`).join(''),
      });
    }

    git.run(['read-tree', '--reset', '-u', commit], { indexFile });
  } finally {
    rmSync(tempDirectory, { recursive: true, force: true });
  }
}
