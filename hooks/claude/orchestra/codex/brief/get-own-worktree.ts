import { realpathSync } from 'node:fs';
import { runGit } from '../../../../shared/git/run-git.ts';

export interface SessionPaths {
  readonly projectRoot: string;
  readonly cwd: string;
}

const ASKED = [
  'rev-parse', '--path-format=absolute', '--show-toplevel', '--git-dir', '--git-common-dir',
] as const;

// The real path of a folder a writing Codex may have: the root of a linked
// worktree of the project's own repository. Both the opening and current
// checkouts of the session are reserved. Other folders give undefined.
export function getOwnWorktree(
  folder: string,
  { projectRoot, cwd }: SessionPaths,
  env: NodeJS.ProcessEnv,
): string | undefined {
  const root = realpathSync(folder);
  const [top, gitDirectory, common] = readCheckout(root, env);
  const [projectTop, , projectCommon] = readCheckout(realpathSync(projectRoot), env);

  if (top !== root || top === projectTop || gitDirectory === common || common !== projectCommon) {
    return undefined;
  }

  return cwd !== projectRoot && readCheckout(realpathSync(cwd), env)[0] === top
    ? undefined : root;
}

// The checkout's root, its git directory and the one its repository's
// worktrees share, none for a directory outside a repository.
function readCheckout(directory: string, env: NodeJS.ProcessEnv): readonly string[] {
  const { status, stdout } = runGit(ASKED, directory, env);

  return status === 0 ? stdout.trimEnd().split('\n').map((path) => realpathSync(path)) : [];
}
