import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { runGit } from '../../../../shared/git/run-git.ts';

// The files git keeps while an operation waits for the person, each under the
// git directory of the work tree, with the operation's name.
const OPERATIONS = [
  { file: 'MERGE_HEAD', name: 'a merge' },
  { file: 'rebase-merge', name: 'a rebase' },
  { file: 'rebase-apply', name: 'a rebase' },
  { file: 'CHERRY_PICK_HEAD', name: 'a cherry-pick' },
  { file: 'REVERT_HEAD', name: 'a revert' },
  { file: 'BISECT_LOG', name: 'a bisect' },
] as const;

const INSIDE = 'true';

// Why a run cannot start in the directory, or undefined when it can: the
// restore point is a git commit, so the directory must lie in a git work
// tree, and an operation in progress would be recorded half done.
export function getGitRefusal(projectRoot: string, env: NodeJS.ProcessEnv): string | undefined {
  const paths = OPERATIONS.flatMap(({ file }) => ['--git-path', file]);
  const run = runGit(['rev-parse', '--is-inside-work-tree', ...paths], projectRoot, env);
  const [inside, ...gitPaths] = run.stdout.split('\n');

  if (run.status !== 0 || inside !== INSIDE) {
    return '/afk starts only in a git work tree, since its restore point is a git commit; '
      + 'open the session in a repository';
  }

  const operation = OPERATIONS
    .map(({ name }, index) => ({ name, path: gitPaths[index] ?? '' }))
    .find(({ path }) => path !== '' && existsSync(resolve(projectRoot, path)));

  return operation === undefined
    ? undefined
    : `/afk does not start while ${ operation.name } is in progress; finish or abort it, `
      + 'then type /afk again';
}
