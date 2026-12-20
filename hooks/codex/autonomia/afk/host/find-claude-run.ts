import { existsSync, readdirSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { runGit } from '../../../../shared/git/run-git.ts';
import { isSafeId } from '../../../../shared/is-safe-id.ts';
import { getSessionsDirectory } from '../../../../shared/settings/list-session-records.ts';
import { stateRoot, userData } from '../../../../shared/store/layout/machine-store.ts';
import { readSessionRun } from '../read-session-run.ts';

// A Claude Code afk run: the session that runs it and its deadline.
export interface ClaudeRun {
  readonly session: string;
  readonly deadline: string;
}

const HARNESS = 'claude';

// The Claude Code run active in the repository of workRoot at the ISO time,
// or undefined when there is none: a session's run state, in the state
// directory of any profile and origin under env's HOME, that has not ended,
// whose deadline has not passed, and whose project root or work root is
// workRoot or shares its git common dir. Claude Code's own start conflict
// (get-run-conflict.ts) judges another session's run by its work root alone,
// in its own state directory; this check widens that rule to the project root
// and to every profile and origin. A state Claude Code calls invalid is
// skipped, as there.
export function findClaudeRun(
  workRoot: string,
  env: NodeJS.ProcessEnv,
  time: string,
): ClaudeRun | undefined {
  const home = env.HOME ?? '';
  const harness = join(userData(home), 'state', HARNESS);
  const repository = getRepository(workRoot, env);

  for (const profile of listFolders(harness)) {
    for (const origin of listFolders(join(harness, profile))) {
      const stateDir = stateRoot(home, { harness: HARNESS, profile, origin });

      for (const session of listFolders(getSessionsDirectory(stateDir)).filter(isSafeId)) {
        const read = readSessionRun(stateDir, session);

        if (read.kind === 'active' && Date.parse(time) <= Date.parse(read.run.deadline)
          && [read.run.projectRoot, read.run.workRoot].some((root) => root === workRoot
            || (repository !== undefined && getRepository(root, env) === repository))) {
          return { session, deadline: read.run.deadline };
        }
      }
    }
  }

  return undefined;
}

// The real path of the git directory every work tree of the repository
// shares, or undefined for a directory that is gone or holds no repository.
function getRepository(root: string, env: NodeJS.ProcessEnv): string | undefined {
  if (!existsSync(root)) {
    return undefined;
  }

  const common = runGit(['rev-parse', '--git-common-dir'], root, env);

  return common.status === 0 ? realpathSync(resolve(root, common.stdout.trimEnd())) : undefined;
}

// The folders in directory, none when it is missing.
function listFolders(directory: string): string[] {
  if (!existsSync(directory)) {
    return [];
  }

  return readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map(({ name }) => name);
}
