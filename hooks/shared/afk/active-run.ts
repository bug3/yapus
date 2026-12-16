import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { runGit } from '../git/run-git.ts';

export function activeRun(cwd: string, env: NodeJS.ProcessEnv): boolean {
  if (!existsSync(cwd)) {
    return false;
  }

  const common = runGit(['rev-parse', '--git-common-dir'], cwd, env);

  return common.status === 0
    && existsSync(join(resolve(cwd, common.stdout.trimEnd()), 'yapus-codex-afk'));
}
