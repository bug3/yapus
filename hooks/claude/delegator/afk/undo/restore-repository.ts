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
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { RestorePoint } from '../restore-point/record-restore-point.ts';
import { getAfkDirectory } from '../state/get-run-directory.ts';
import { getGit, type Git } from './get-git.ts';
import { readRefsUnder, type RefCommand, runRefTransaction } from './move-refs.ts';

const RECORDED_REFS = ['refs/heads', 'refs/tags'];
const IGNORE_FILES = ':(glob)**/.gitignore';
const NUL = '\0';
// git cat-file --batch-check's answer for an object it does not have ends
// with this.
const MISSING = ' missing';
const TEMP_PREFIX = 'yapus-undo-';
// The name of a path's stage 0 entry in the index, for git cat-file.
const INDEX_ENTRY = ':0:';
const GIT_DIRECTORY = '.git';
const PARENT = '..';

// Makes the repository equal to target: every value under refs/heads/ and
// refs/tags/ (a ref target does not hold is deleted), HEAD, the working tree
// and the index. Each step sets values, so taking it again changes nothing. The
// working tree gets target's working tree commit: of the files it lacks,
// those getRemovedByRestore names are removed and the rest stay, and so does
// every file under the directory of runs of git's cwd, the work root, and
// under runs, the directory of runs the run directory lies in, when it lies
// inside the work tree, even when an ignore rule no longer covers it. The
// index gets target's index commit. target's names and values must have
// passed getPointRefusal.
export function restoreRepository(git: Git, target: RestorePoint, runs?: string): void {
  const kept = getKeptPaths(git, runs);

  restoreRefs(git, target.refs);
  restoreHead(git, target);
  restoreWorkingTree(git, target.workingTree, kept);
  git.run(['read-tree', '--reset', target.index]);
  // Exit 1 names a file that differs from the index: an unstaged change.
  git.read(['update-index', '-q', '--refresh']);
}

// The directories of runs the restore keeps, relative to git's cwd: its own,
// and runs when its real path lies inside the work tree, since git refuses a
// pathspec outside it once refs and HEAD are already restored.
function getKeptPaths(git: Git, runs: string | undefined): readonly string[] {
  const own = getAfkDirectory(git.cwd);
  const ownPath = relative(git.cwd, own);

  if (runs === undefined || resolve(runs) === resolve(own)) {
    return [ownPath];
  }

  const real = realpathSync(runs);
  const inTree = relative(realpathSync(getTopGit(git).cwd), real);
  const isInside = inTree !== PARENT && !inTree.startsWith(`${ PARENT }${ sep }`)
    && !isAbsolute(inTree);

  return isInside ? [ownPath, relative(realpathSync(git.cwd), real)] : [ownPath];
}

// Of the paths, relative to the repository's top, that the commit lacks,
// those the restore of the working tree to the commit removes: the ones git
// add -A takes, tracked in the index or not ignored by the present rules and
// below no link, file or repository nested now, that the commit's own ignore
// rules do not ignore either. A file ignored at the handover or now stays.
// restoreWorkingTree removes by this rule, and the undo leaves out the copies
// of these files, which the run created.
export function getRemovedByRestore(
  git: Git,
  commit: string,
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
  const ignoredThen = getIgnoredByCommit(git, commit, plain);

  return new Set(plain.filter((path, index) =>
    (indexed[index] !== `${ INDEX_ENTRY }${ path }${ MISSING }` || !ignoredNow.has(path))
    && !ignoredThen.has(path)));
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

// The paths, relative to the repository's top, that the commit's ignore rules
// ignore: its .gitignore files, with the repository's info/exclude and
// core.excludesFile. check-ignore reads them in a temporary work tree that
// holds the commit's .gitignore files alone, and with an empty index, so a
// path the present rules or index treat otherwise is judged as at the commit.
// A .gitignore the commit lacks, such as one that ignores itself, adds no
// rule. A git command that fails throws with git's first line.
function getIgnoredByCommit(
  git: Git,
  commit: string,
  paths: readonly string[],
): ReadonlySet<string> {
  if (paths.length === 0) {
    return new Set();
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

    const ignored = rules.read([...repository, 'check-ignore', '--no-index', '-z', '--stdin'], {
      indexFile: join(tempDirectory, 'empty-index'),
      input: paths.map((path) => `${ path }${ NUL }`).join(''),
    });

    return new Set(ignored.stdout.split(NUL).filter((path) => path !== ''));
  } finally {
    rmSync(tempDirectory, { recursive: true, force: true });
  }
}

// The deletes run in a transaction before the one of the updates, since git
// refuses one transaction that deletes a ref and creates one whose name holds
// the deleted name as a directory, or the reverse (feat/login and
// feat/login/v2). A retry after the first reads the refs again and finishes.
function restoreRefs(git: Git, target: Readonly<Record<string, string>>): void {
  const present = new Map(RECORDED_REFS.flatMap((prefix) => [...readRefsUnder(git, prefix)]));

  runRefTransaction(git, [...present]
    .filter(([name]) => !Object.hasOwn(target, name))
    .map(([name, value]): RefCommand => ({ verb: 'delete', name, value })));
  runRefTransaction(git, Object.entries(target)
    .filter(([name, value]) => present.get(name) !== value)
    .map(([name, value]): RefCommand => ({ verb: 'update', name, value })));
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
// written again. A file the commit lacks that its own ignore rules ignore
// leaves that index first, so the files it removes are those
// getRemovedByRestore names. The copy keeps the index's times: with a later
// time, git takes a file changed in the second the index was written as
// unchanged, and leaves the run's content in place (20 of 20 such files, git
// 2.56).
function restoreWorkingTree(git: Git, commit: string, kept: readonly string[]): void {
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
    const ignored = getIgnoredByCommit(git, commit, lacked);

    if (ignored.size > 0) {
      getTopGit(git).run(['update-index', '--force-remove', '-z', '--stdin'], {
        indexFile,
        input: [...ignored].map((path) => `${ path }${ NUL }`).join(''),
      });
    }

    git.run(['read-tree', '--reset', '-u', commit], { indexFile });
  } finally {
    rmSync(tempDirectory, { recursive: true, force: true });
  }
}
