import { isAbsolute, relative, sep } from 'node:path';
import { runGit } from '../../../../shared/git/run-git.ts';

const WORKTREE = 'worktree ';
const PARENT = '..';

// The path a file of another worktree of the repository has from the project
// root, read as if the file lay in the project's own worktree, where it lands
// once its branch has merged. Undefined for a file of the project's own
// worktree or of none, and for a project in no repository. Both paths are real
// paths, as git lists its worktrees. Reads only; a git that cannot run throws.
export function findPathInWorktree(file: string, projectRoot: string): string | undefined {
  const { status, stdout } = runGit(
    ['worktree', 'list', '--porcelain', '-z'],
    projectRoot,
    process.env,
  );
  const worktrees = status === 0
    ? stdout.split('\0')
      .filter((line) => line.startsWith(WORKTREE))
      .map((line) => line.slice(WORKTREE.length))
    : [];
  const own = findInnermost(worktrees, projectRoot);
  const other = findInnermost(worktrees, file);

  return own === undefined || other === undefined || own === other
    ? undefined
    : relative(relative(own, projectRoot), relative(other, file));
}

// The worktree that holds the path, the innermost where one lies in another.
function findInnermost(worktrees: readonly string[], path: string): string | undefined {
  return worktrees
    .filter((worktree) => {
      const inside = relative(worktree, path);

      return !isAbsolute(inside) && inside !== PARENT && !inside.startsWith(`${ PARENT }${ sep }`);
    })
    .toSorted((one, other) => other.length - one.length)[0];
}
