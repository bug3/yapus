import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { spawnWithInput } from '../../../shared/spawn/spawn-with-input.ts';

// run.sh beside hooks/codex in the repository and in the Codex market alike.
const RUN_SCRIPT = join(import.meta.dirname, '../../../run.sh');
const PROGRAM_FOLDER = 'claude/autonomia/afk';
const MAX_OUTPUT_BYTES = 16 * 1024 * 1024;
const MISSING = 'ENOENT';
const TIMED_OUT = 'ETIMEDOUT';
const NO_PROCESS = 'ESRCH';

// The Claude Code afk programs a Codex adapter runs.
export type Program = 'door' | 'stop' | 'prompt' | 'command' | 'recall' | 'record'
  | 'verdict/codex';

export type ProgramRun =
  | { readonly kind: 'exited'; readonly status: number; readonly stdout: string;
    readonly stderr: string }
  | { readonly kind: 'timeout' }
  | { readonly kind: 'missing' };

export interface ProgramInput {
  readonly stdin: string;
  readonly env: NodeJS.ProcessEnv;
  readonly limitMs: number;
}

// Runs a Claude Code afk program through hooks/run.sh with the words after
// its name, the stdin and the environment given, within limitMs. A run that
// ends with an exit code comes back for the caller to judge; missing when
// run.sh or bash cannot be found. Any other failure to run throws.
export function runProgram(
  program: Program,
  words: readonly string[],
  input: ProgramInput,
): ProgramRun {
  const { stdin, env, limitMs } = input;

  if (!existsSync(RUN_SCRIPT)) {
    return { kind: 'missing' };
  }

  // detached gives bash a process group of its own, so a timeout stops the
  // node run.sh started too, which the kill of spawnSync, reaching bash alone,
  // would leave running. spawnSync honours detached, though neither its
  // documentation nor its types name it; the timeout test fails when it stops.
  const options = {
    input: stdin, env, timeout: limitMs, killSignal: 'SIGKILL', detached: true,
    encoding: 'utf8', maxBuffer: MAX_OUTPUT_BYTES,
  } as const;
  const name = `${ PROGRAM_FOLDER }/${ program }`;
  const run = spawnWithInput('bash', [RUN_SCRIPT, name, ...words], options);
  const code = errorCode(run.error);

  if (code === MISSING) {
    return { kind: 'missing' };
  }

  if (run.error === undefined && run.status !== null) {
    return { kind: 'exited', status: run.status, stdout: run.stdout, stderr: run.stderr };
  }

  // A timeout, output past the limit or a signal stopped bash short of its
  // exit and left the node it started.
  killGroup(run.pid);

  if (code === TIMED_OUT) {
    return { kind: 'timeout' };
  }

  const detail = run.error?.message ?? `killed by ${ String(run.signal) }`;

  throw new Error(`Yapus autonomia could not run the afk ${ program } program: ${ detail }. `
    + 'Check the installation.');
}

function killGroup(pid: number): void {
  // A pid of 0 would name this process's own group.
  if (pid <= 0) {
    return;
  }

  try {
    process.kill(-pid, 'SIGKILL');
  } catch (error) {
    // The group is gone once every process in it has ended.
    if (errorCode(error) !== NO_PROCESS) {
      throw error;
    }
  }
}

function errorCode(error: unknown): unknown {
  return error instanceof Error && 'code' in error ? error.code : undefined;
}
