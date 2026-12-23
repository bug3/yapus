import { isUtf8 } from 'node:buffer';
import { spawnSync } from 'node:child_process';

const GIT_TIMEOUT_MS = 5000;
const MAX_OUTPUT_BYTES = 64 * 1024 * 1024;
const GIT_VARIABLE_PREFIX = 'GIT_';
// The variables Git itself names as local to a repository, as git rev-parse
// --local-env-vars lists them: each sends a git call to another repository,
// index, work tree or object store, or carries config that can.
const LOCAL_GIT_VARIABLES: ReadonlySet<string> = new Set([
  'GIT_ALTERNATE_OBJECT_DIRECTORIES',
  'GIT_COMMON_DIR',
  'GIT_CONFIG',
  'GIT_CONFIG_COUNT',
  'GIT_CONFIG_PARAMETERS',
  'GIT_DIR',
  'GIT_GRAFT_FILE',
  'GIT_IMPLICIT_WORK_TREE',
  'GIT_INDEX_FILE',
  'GIT_NO_REPLACE_OBJECTS',
  'GIT_OBJECT_DIRECTORY',
  'GIT_PREFIX',
  'GIT_REPLACE_REF_BASE',
  'GIT_SHALLOW_FILE',
  'GIT_WORK_TREE',
]);

export interface GitRun {
  readonly status: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly invalidUtf8?: true;
}

export type GitRunner = (args: readonly string[], cwd: string, env: NodeJS.ProcessEnv) => GitRun;

export type EnvFilter = (env: NodeJS.ProcessEnv) => NodeJS.ProcessEnv;

// The error of a run that gave no exit code, with what git wrote to stderr
// before it ended, as execFileSync's errors carry it; a failed start has none.
function cutOff(message: string, stderr: Buffer | null): Error & { readonly stderr: string } {
  return Object.assign(new Error(message), { stderr: stderr?.toString('utf8') ?? '' });
}

// What a run that threw had written to stderr, or '' for any other error.
export function stderrOf(error: unknown): string {
  return error instanceof Error && 'stderr' in error && typeof error.stderr === 'string'
    ? error.stderr : '';
}

// runGitWithin's runner at its default limit of 5000 ms.
export function runGit(args: readonly string[], cwd: string, env: NodeJS.ProcessEnv): GitRun {
  return runGitWithin(GIT_TIMEOUT_MS)(args, cwd, env);
}

// The runner of a git command in cwd within timeoutMs. A run that ends with an
// exit code, zero or not, comes back for the caller to judge; a timeout, a
// spawn error or a kill by signal throws an error that holds stderr. env
// reaches git through clean: withoutGitVariables for a command that reads,
// withoutLocalGitVariables for one that must keep its caller's identity, such
// as a commit.
export function runGitWithin(
  timeoutMs: number,
  clean: EnvFilter = withoutGitVariables,
): GitRunner {
  return (args, cwd, env) => {
    const run = spawnSync('git', ['--literal-pathspecs', ...args], {
      cwd,
      env: clean(env),
      timeout: timeoutMs,
      maxBuffer: MAX_OUTPUT_BYTES,
      // Codex's sandbox on Linux refuses the shutdown with which Node ends a stdin pipe.
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    if (run.error !== undefined) {
      throw cutOff(`git ${ args.join(' ') }: ${ run.error.message }`, run.stderr);
    }

    if (run.status === null) {
      throw cutOff(`git ${ args.join(' ') }: killed by ${ String(run.signal) }`, run.stderr);
    }

    // Only a byte check distinguishes malformed output from a literal replacement character.
    return {
      status: run.status, stdout: run.stdout.toString('utf8'),
      stderr: run.stderr.toString('utf8'),
      ...isUtf8(run.stdout) ? {} : { invalidUtf8: true },
    };
  };
}

// A copy of env without the GIT_* variables a git hook exports, as they would
// send a git call elsewhere.
export function withoutGitVariables(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(env)
    .filter(([name]) => !name.startsWith(GIT_VARIABLE_PREFIX)));
}

// A copy of env without the variables that send a git call to another
// repository, index or work tree. The caller's identity (GIT_AUTHOR_*,
// GIT_COMMITTER_*) and its config files (GIT_CONFIG_GLOBAL, GIT_CONFIG_SYSTEM,
// GIT_CONFIG_NOSYSTEM) stay.
export function withoutLocalGitVariables(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(env)
    .filter(([name]) => !LOCAL_GIT_VARIABLES.has(name)));
}
