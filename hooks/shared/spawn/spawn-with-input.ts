import {
  execFileSync, spawnSync, type SpawnSyncOptions, type SpawnSyncReturns, type StdioOptions,
} from 'node:child_process';
import { closeSync, mkdtempSync, openSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export type SpawnInput = string | NodeJS.ArrayBufferView;

type Options = Omit<SpawnSyncOptions, 'input'> & { readonly input?: SpawnInput | undefined };
type TextOptions = Options & { readonly encoding: BufferEncoding };

const PRIVATE_FILE = 0o600;

// spawnSync, with its input given to the child as an open file. When Node
// writes the input itself, the write now and then never ends on macOS, and
// the child waits for the rest until the time limit: measured with Node
// 26.15.0 on a loaded machine, 42 of 15115 calls that sent 1.2 MB to a bare
// `cat` stopped, 1 of 65429 with 200 bytes and 0 of 41360 from a file. The
// file is removed before the child starts, so no end of the program leaves it
// behind. Throws when the temporary directory cannot be written.
export function spawnWithInput(
  command: string,
  args: readonly string[],
  options: TextOptions,
): SpawnSyncReturns<string>;

export function spawnWithInput(
  command: string,
  args: readonly string[],
  options: Options,
): SpawnSyncReturns<Buffer>;

export function spawnWithInput(
  command: string,
  args: readonly string[],
  { input, ...options }: Options,
): SpawnSyncReturns<string | Buffer> {
  return withStdin(input, options.stdio, (stdio) =>
    spawnSync(command, args, { ...options, stdio }));
}

// execFileSync in the same way: the child's stdout, or a throw unless it
// exits 0.
export function execWithInput(
  command: string,
  args: readonly string[],
  options: TextOptions,
): string;

export function execWithInput(command: string, args: readonly string[], options: Options): Buffer;

export function execWithInput(
  command: string,
  args: readonly string[],
  { input, ...options }: Options,
): string | Buffer {
  return withStdin(input, options.stdio, (stdio) =>
    execFileSync(command, args, { ...options, stdio }));
}

// Runs start with the stdio given, 'pipe' when it is left out, its stdin the
// open file of the input; with no input, with that stdio as it is.
function withStdin<Result>(
  input: SpawnInput | undefined,
  stdio: StdioOptions = 'pipe',
  start: (stdio: StdioOptions) => Result,
): Result {
  if (input === undefined) {
    return start(stdio);
  }

  const stdin = openInput(input);
  const [, stdout, stderr] = typeof stdio === 'string' ? [stdio, stdio, stdio] : stdio;

  try {
    return start([stdin, stdout, stderr]);
  } finally {
    closeSync(stdin);
  }
}

function openInput(input: SpawnInput): number {
  const directory = mkdtempSync(join(tmpdir(), 'yapus-stdin-'));
  const path = join(directory, 'stdin');

  try {
    writeFileSync(path, input, { mode: PRIVATE_FILE });

    return openSync(path, 'r');
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
