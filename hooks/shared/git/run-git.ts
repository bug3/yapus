import { isUtf8 } from 'node:buffer';
import { spawnSync } from 'node:child_process';

const GIT_TIMEOUT_MS = 5000;
const MAX_OUTPUT_BYTES = 64 * 1024 * 1024;
const GIT_VARIABLE_PREFIX = 'GIT_';

export interface GitRun {
  readonly status: number;
  readonly stdout: string;
  readonly invalidUtf8?: true;
}

export type GitRunner = (args: readonly string[], cwd: string, env: NodeJS.ProcessEnv) => GitRun;

// runGitWithin's runner at its default limit of 5000 ms.
export function runGit(args: readonly string[], cwd: string, env: NodeJS.ProcessEnv): GitRun {
  return runGitWithin(GIT_TIMEOUT_MS)(args, cwd, env);
}

// The runner of a reading git command in cwd within timeoutMs. A run that ends
// with an exit code, zero or not, comes back for the caller to judge; a
// timeout, a spawn error or a kill by signal throws. The GIT_* variables a
// git hook exports are left out of env, as they would send the call elsewhere.
export function runGitWithin(timeoutMs: number): GitRunner {
  return (args, cwd, env) => {
    const kept = Object.entries(env)
      .filter(([name]) => !name.startsWith(GIT_VARIABLE_PREFIX));
    const run = spawnSync('git', ['--literal-pathspecs', ...args], {
      cwd,
      env: Object.fromEntries(kept),
      timeout: timeoutMs,
      maxBuffer: MAX_OUTPUT_BYTES,
    });

    if (run.error !== undefined) {
      throw new Error(`git ${ args.join(' ') }: ${ run.error.message }`);
    }

    if (run.status === null) {
      throw new Error(`git ${ args.join(' ') }: killed by ${ String(run.signal) }`);
    }

    // Only a byte check distinguishes malformed output from a literal replacement character.
    return {
      status: run.status, stdout: run.stdout.toString('utf8'),
      ...isUtf8(run.stdout) ? {} : { invalidUtf8: true },
    };
  };
}
