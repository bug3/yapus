import { isAbsolute, join, relative } from 'node:path';
import { getFirstLine } from '../get-first-line.ts';

// Codex's macOS sandbox gives a command CODEX_SANDBOX=seatbelt, answers mkdir,
// an open that writes, rename and unlink outside its writable roots with EPERM
// and lets a read of a file there through (measured with `codex sandbox`,
// codex-cli 0.178.0; mkdtemp with 0.180.0). No other sandbox was measured, so
// elsewhere the first line stays.
const SEATBELT = 'seatbelt';
const REFUSED = 'EPERM';
const WRITES: ReadonlySet<string> = new Set(['mkdir', 'mkdtemp', 'open', 'rename', 'unlink']);

// The one line a command prints for an error: when the command runs under
// Codex's macOS sandbox and the error is that sandbox's refusal of a write
// under the Yapus store of HOME, the line names the path, the session's
// sandbox and the approval of this one command; otherwise it is the error's
// first line.
export function writeRefusal(error: unknown, env: Readonly<NodeJS.ProcessEnv>): string {
  const path = env.CODEX_SANDBOX === SEATBELT ? refusedPath(error, env.HOME ?? '') : undefined;

  return path === undefined ? getFirstLine(error)
    : `This session's sandbox does not let the command write ${ path }. `
      + 'Approve this one command to run outside the sandbox, then run it again';
}

function refusedPath(error: unknown, home: string): string | undefined {
  if (!isAbsolute(home) || !(error instanceof Error) || !('code' in error)
    || !('syscall' in error) || !('path' in error) || typeof error.path !== 'string'
    || error.code !== REFUSED || !WRITES.has(String(error.syscall))) {
    return undefined;
  }

  const inside = relative(join(home, '.yapus'), error.path);

  return inside.startsWith('..') || isAbsolute(inside) ? undefined : error.path;
}
