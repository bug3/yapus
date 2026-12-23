import { spawn } from 'node:child_process';

// How a finish command ended, with the last lines of its stdout and stderr
// read together: it exited, with its code unless a signal ended it, or it
// passed its limit and was killed.
export type CommandRun =
  | { readonly kind: 'exit'; readonly exitCode: number | undefined; readonly tail: string }
  | { readonly kind: 'timeout'; readonly tail: string };

const MS_PER_SECOND = 1000;
const TAIL_LINES = 20;
const TAIL_CHARACTERS = 2000;
// The output kept while the command runs, its end; the tail is cut from it.
const KEPT_BYTES = 64 * 1024;
// The time after the limit for the output already written to be read before
// the streams are dropped.
const DRAIN_MS = 200;
const EXIT_DRAIN_MS = 3000;
const KILL = 'SIGKILL';
// The group is gone (ESRCH), or, on macOS, holds only processes that have
// exited and wait to be reaped (EPERM): either way nothing is left to kill.
const NOTHING_TO_KILL: readonly unknown[] = ['ESRCH', 'EPERM'];
// The process group ids of the commands running now.
const running = new Set<number>();

// Where a finish command runs: the run's work root and the environment the
// guard judged it under.
export interface CommandPlace {
  readonly projectRoot: string;
  readonly env: NodeJS.ProcessEnv;
}

// Runs the command with bash from the place's root in the place's
// environment, with an empty stdin, in a process group of its own. At the
// limit the group is killed; once the shell exits, what it left running in
// the group is killed too, so no process of the check outlives it and a child
// that holds the output open does not hold the check until the limit.
export async function runFinishCommand(
  command: string,
  place: CommandPlace,
  limitSeconds: number,
): Promise<CommandRun> {
  const child = spawn('bash', ['-c', command], {
    cwd: place.projectRoot,
    env: place.env,
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const { pid } = child;
  let kept = Buffer.alloc(0);
  let hasExited = false;
  let isTimedOut = false;
  let exitCode: number | undefined;

  function keep(chunk: Buffer): void {
    kept = Buffer.concat([kept, chunk]);
    kept = kept.subarray(Math.max(0, kept.length - KEPT_BYTES));
  }

  child.stdout.on('data', keep);
  child.stderr.on('data', keep);

  if (pid !== undefined) {
    running.add(pid);
  }

  return new Promise((resolve, reject) => {
    let drop: NodeJS.Timeout | undefined;

    // A process outside the group may still hold the output open, whether
    // the shell exited before the limit or was killed at it; dropping the
    // streams then ends the wait: DRAIN_MS after the limit, or EXIT_DRAIN_MS
    // after the exit, which leaves the output written before it time to be
    // read.
    const dropAfter = (ms: number): void => {
      clearTimeout(drop);
      drop = setTimeout(() => {
        child.stdout.destroy();
        child.stderr.destroy();
      }, ms);
    };
    const timer = setTimeout(() => {
      isTimedOut = !hasExited;
      killGroup(pid);
      dropAfter(DRAIN_MS);
    }, limitSeconds * MS_PER_SECOND);

    child.on('error', (error) => {
      clearTimeout(timer);
      clearTimeout(drop);
      forget(pid);
      reject(error);
    });
    child.on('exit', (code) => {
      hasExited = true;
      exitCode = code ?? undefined;
      killGroup(pid);

      if (!isTimedOut) {
        dropAfter(EXIT_DRAIN_MS);
      }
    });
    child.on('close', () => {
      const tail = getTail(kept.toString('utf8'));

      clearTimeout(timer);
      clearTimeout(drop);
      forget(pid);
      resolve(isTimedOut ? { kind: 'timeout', tail } : { kind: 'exit', exitCode, tail });
    });
  });
}

// Kills the group of every command running now, for a program that is about
// to end before its commands do, such as on a signal.
export function killRunningCommands(): void {
  for (const pid of running) {
    killGroup(pid);
  }
}

function forget(pid: number | undefined): void {
  if (pid !== undefined) {
    running.delete(pid);
  }
}

function killGroup(pid: number | undefined): void {
  if (pid === undefined) {
    return;
  }

  try {
    process.kill(-pid, KILL);
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && NOTHING_TO_KILL.includes(error.code))) {
      throw error;
    }
  }
}

// The last lines of the output, at most TAIL_CHARACTERS of them.
function getTail(output: string): string {
  const tail = output.trimEnd().split('\n').slice(-TAIL_LINES).join('\n');

  return tail.slice(Math.max(0, tail.length - TAIL_CHARACTERS));
}
