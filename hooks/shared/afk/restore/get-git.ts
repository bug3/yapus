import { spawnWithInput } from '../../spawn/spawn-with-input.ts';
import { getCallerGitEnv } from './get-caller-git-env.ts';
import { PRIVATE_INDEX } from './get-tree-stamp.ts';

// read-tree -u and add -A touch every changed file of the tree, which in a
// large repository takes longer than a reading command.
const GIT_TIMEOUT_MS = 60000;
// One line of for-each-ref is about 100 bytes; this holds hundreds of
// thousands of branches and tags.
const MAX_OUTPUT_BYTES = 64 * 1024 * 1024;
const RUN_STATUSES: readonly number[] = [0];
const READ_STATUSES: readonly number[] = [0, 1];

export interface GitOptions {
  // Text on git's stdin.
  readonly input?: string;
  // An index file git reads and writes instead of the repository's.
  readonly indexFile?: string;
}

export interface GitRun {
  readonly status: number;
  readonly stdout: string;
}

export interface Git {
  readonly cwd: string;
  // The trimmed stdout of git run with args; throws with git's first line
  // unless git exits 0.
  readonly run: (args: readonly string[], options?: GitOptions) => string;
  // The exit code and stdout of git run with args, for a command whose exit
  // 1 is an answer; throws unless git exits 0 or 1.
  readonly read: (args: readonly string[], options?: GitOptions) => GitRun;
}

// git in cwd in the environment the restore point was recorded in, so undo
// sees the repository, the ignore rules and the identity the person's own git
// sees.
export function getGit(cwd: string): Git {
  const env = getCallerGitEnv(process.env);
  const spawn = (statuses: readonly number[]) =>
    (args: readonly string[], options: GitOptions = {}): GitRun => {
      const invocation = options.indexFile === undefined ? args : [...PRIVATE_INDEX, ...args];
      const run = spawnWithInput('git', invocation, {
        cwd,
        encoding: 'utf8',
        env: options.indexFile === undefined ? env : { ...env, GIT_INDEX_FILE: options.indexFile },
        input: options.input,
        timeout: GIT_TIMEOUT_MS,
        maxBuffer: MAX_OUTPUT_BYTES,
      });
      const command = `git ${ args.join(' ') }`;

      if (run.error !== undefined) {
        throw new Error(`${ command }: ${ run.error.message }`);
      }

      if (run.status === null || !statuses.includes(run.status)) {
        const cause = run.stderr.split('\n')[0] ?? '';
        const ending = run.signal ?? `exit ${ String(run.status) }`;

        throw new Error(`${ command } in ${ cwd }: ${ cause === '' ? ending : cause }`);
      }

      return { status: run.status, stdout: run.stdout };
    };
  const run = spawn(RUN_STATUSES);

  return {
    cwd,
    run: (args, options) => run(args, options).stdout.trim(),
    read: spawn(READ_STATUSES),
  };
}
