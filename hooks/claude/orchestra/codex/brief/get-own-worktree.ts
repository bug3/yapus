import { realpathSync } from 'node:fs';
import { runGit } from '../../../../shared/git/run-git.ts';

const ASKED = [
  'rev-parse', '--path-format=absolute', '--show-toplevel', '--git-dir', '--git-common-dir',
] as const;

// The real path of a folder a writing Codex may have: the root of a linked
// worktree of the project's own repository, other than the one the session
// works in. Anything else gives undefined, the main checkout and another
// repository among them, since no person approves the write.
export function getOwnWorktree(
  folder: string,
  projectRoot: string,
  env: NodeJS.ProcessEnv,
): string | undefined {
  const root = realpathSync(folder);
  const [top, gitDirectory, common] = readCheckout(root, env);
  const [projectTop, , projectCommon] = readCheckout(realpathSync(projectRoot), env);

  return top === root && top !== projectTop && gitDirectory !== common && common === projectCommon
    ? root : undefined;
}

// The checkout's root, its git directory and the one its repository's
// worktrees share, none for a directory outside a repository.
function readCheckout(directory: string, env: NodeJS.ProcessEnv): readonly string[] {
  const { status, stdout } = runGit(ASKED, directory, env);

  return status === 0 ? stdout.trimEnd().split('\n').map((path) => realpathSync(path)) : [];
}
