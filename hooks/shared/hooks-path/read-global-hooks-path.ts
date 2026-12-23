import { spawnSync } from 'node:child_process';

const GIT_TIMEOUT_MS = 5000;
// Git leaves the files a config includes out of a read of one file unless told otherwise.
const READ_ARGS = [
  'config', '--global', '--includes', '--type=path', '--get', 'core.hooksPath',
];
const UNSET_STATUS = 1;

// What tells the person how to find the file that sets the path, which a refusal ends with.
export const FIND_HOOKS_PATH = 'unset it first, in the file that git config --global --includes '
  + '--show-origin --get core.hooksPath names';

// The global core.hooksPath in the form git expands, from the global config or a file it
// includes, or undefined when unset; throws when git fails any other way.
export function readGlobalHooksPath(): string | undefined {
  const readRun = spawnSync('git', READ_ARGS, {
    encoding: 'utf8', timeout: GIT_TIMEOUT_MS,
    // See hooks/shared/git/run-git.ts.
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  if (readRun.status === UNSET_STATUS) {
    return undefined;
  }

  if (readRun.status !== 0) {
    throw new Error(`git config could not read core.hooksPath: ${ readRun.stderr.trim() }`);
  }

  return readRun.stdout.trimEnd();
}
