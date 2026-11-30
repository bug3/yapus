import { copyFileSync, mkdtempSync, rmSync, statSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import type { RestorePoint } from '../restore-point/record-restore-point.ts';
import { getAfkDirectory } from '../state/get-run-directory.ts';
import type { Git } from './get-git.ts';
import { readRefsUnder, type RefCommand, runRefTransaction } from './move-refs.ts';

const RECORDED_REFS = ['refs/heads', 'refs/tags'];

// Makes the repository equal to target: every value under refs/heads/ and
// refs/tags/ (a ref target does not hold is deleted), HEAD, the working tree
// and the index. Each step sets values, so taking it again changes nothing. The
// working tree gets target's working tree commit: files git does not ignore
// that it lacks are removed, ignored files stay, and so does every file under
// the directory of runs of git's cwd, the project root, even when an ignore
// rule no longer covers it. The index gets target's index commit. target's
// names and values must have passed getPointRefusal.
export function restoreRepository(git: Git, target: RestorePoint): void {
  restoreRefs(git, target.refs);
  restoreHead(git, target);
  restoreWorkingTree(git, target.workingTree);
  git.run(['read-tree', '--reset', target.index]);
  // Exit 1 names a file that differs from the index: an unstaged change.
  git.read(['update-index', '-q', '--refresh']);
}

function restoreRefs(git: Git, target: Readonly<Record<string, string>>): void {
  const present = new Map(RECORDED_REFS.flatMap((prefix) => [...readRefsUnder(git, prefix)]));

  runRefTransaction(git, [
    ...Object.entries(target)
      .filter(([name, value]) => present.get(name) !== value)
      .map(([name, value]): RefCommand => ({ verb: 'update', name, value })),
    ...[...present]
      .filter(([name]) => !Object.hasOwn(target, name))
      .map(([name, value]): RefCommand => ({ verb: 'delete', name, value })),
  ]);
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
// written again. The copy keeps the index's times: with a later time, git
// takes a file changed in the second the index was written as unchanged, and
// leaves the run's content in place (20 of 20 such files, git 2.56).
function restoreWorkingTree(git: Git, commit: string): void {
  const kept = relative(git.cwd, getAfkDirectory(git.cwd));
  const indexPath = resolve(git.cwd, git.run(['rev-parse', '--git-path', 'index']));
  const tempDirectory = mkdtempSync(join(tmpdir(), 'yapus-undo-'));
  const indexFile = join(tempDirectory, 'index');

  try {
    const index = statSync(indexPath, { throwIfNoEntry: false });

    if (index !== undefined) {
      copyFileSync(indexPath, indexFile);
      utimesSync(indexFile, index.atime, index.mtime);
    }

    git.run(['add', '-A'], { indexFile });
    git.run(['rm', '--cached', '-r', '-q', '--ignore-unmatch', '--', kept], { indexFile });
    git.run(['read-tree', '--reset', '-u', commit], { indexFile });
  } finally {
    rmSync(tempDirectory, { recursive: true, force: true });
  }
}
