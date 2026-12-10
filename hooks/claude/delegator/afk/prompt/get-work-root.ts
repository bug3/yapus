import { existsSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { runGit } from '../../../../shared/git/run-git.ts';

// A git work tree a directory lies in: its top-level, in the directory's own
// path form when that form leads to it, and the real paths of that top-level
// and of the git directory every work tree of its repository shares.
interface WorkTree {
  readonly top: string;
  readonly realTop: string;
  readonly repository: string;
}

const INSIDE = 'true';

// The run's work root, where its git work happens: the top-level of the work
// tree cwd lies in when that work tree is another one of the repository that
// holds projectRoot, such as a worktree the session entered or moved into with
// cd; else projectRoot, the directory the session was opened in. No cwd, a cwd
// in projectRoot's own work tree, in another repository or in no work tree
// gives projectRoot, so a start refuses nothing new.
export function getWorkRoot(
  cwd: string | undefined,
  projectRoot: string,
  env: NodeJS.ProcessEnv,
): string {
  const own = cwd === undefined ? undefined : readWorkTree(cwd, env);

  if (own === undefined) {
    return projectRoot;
  }

  const project = readWorkTree(projectRoot, env);

  return project?.repository === own.repository && project.realTop !== own.realTop
    ? own.top
    : projectRoot;
}

// The work tree an existing absolute directory lies in, or undefined outside
// one, a git directory included.
function readWorkTree(directory: string, env: NodeJS.ProcessEnv): WorkTree | undefined {
  if (!isDirectory(directory)) {
    return undefined;
  }

  const run = runGit(
    ['rev-parse', '--is-inside-work-tree', '--show-cdup', '--show-toplevel', '--git-common-dir'],
    directory,
    env,
  );
  const [inside, cdup, topLevel, commonDir] = run.stdout.split('\n');

  if (run.status !== 0 || inside !== INSIDE || cdup === undefined || topLevel === undefined
    || commonDir === undefined) {
    return undefined;
  }

  // git counts cdup and a relative common dir from the real directory, so a
  // link below the top-level leads the directory's own form elsewhere; the
  // top-level git prints is then taken.
  const realTop = realpathSync(topLevel);
  const top = resolve(directory, cdup);

  return {
    top: existsSync(top) && realpathSync(top) === realTop ? top : realTop,
    realTop,
    repository: realpathSync(resolve(realpathSync(directory), commonDir)),
  };
}

function isDirectory(path: string): boolean {
  return isAbsolute(path) && statSync(path, { throwIfNoEntry: false })?.isDirectory() === true;
}
