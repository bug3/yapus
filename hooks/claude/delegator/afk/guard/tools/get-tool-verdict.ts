import { lstatSync, realpathSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import {
  getBashVerdict,
  type GuardContext,
  type GuardVerdict,
} from '../bash/get-bash-verdict.ts';
import { isCredentialPath } from '../bash/get-credentials-skip.ts';
import { guardReasons } from '../bash/guard-reasons.ts';
import { listBackupPaths } from '../bash/list-backup-paths.ts';
import { toFullRealPath, toRealPath } from '../bash/resolve-path-word.ts';
import { getMcpSkip } from './get-mcp-skip.ts';
import { toolReasons } from './tool-reasons.ts';

// The path a file tool's write lands on, or a link that leads to nothing,
// through which the write would create a file unseen.
type Landing =
  | { readonly kind: 'path'; readonly path: string }
  | { readonly kind: 'dangling'; readonly path: string };

const PASS: GuardVerdict = { kind: 'pass' };
const BASH = 'Bash';
const BASH_COMMAND = 'command';
// The tools that write one file, each with the input field naming it.
const FILE_TOOLS: ReadonlyMap<string, string> = new Map([
  ['Write', 'file_path'],
  ['Edit', 'file_path'],
  ['NotebookEdit', 'notebook_path'],
]);
const HOME_MARK = '~';
const HOME_PREFIX = '~/';

// The guard's verdict on a tool call of a run (W6): a Bash command by the
// Bash guard; a Write, Edit or NotebookEdit through a dangling link is
// refused, one under a directory or a file of credentials is skipped, and
// one over an existing file outside the project
// root or one git does not track is backed up first; an MCP tool that may
// spend money or send a change off the machine is skipped, with the tool's
// name and input as the ready command. Every other call passes. A git run
// that fails throws.
export function getToolVerdict(
  tool: string,
  input: Readonly<Record<string, unknown>>,
  context: GuardContext,
): GuardVerdict {
  if (tool === BASH) {
    const command = input[BASH_COMMAND];

    return typeof command === 'string' ? getBashVerdict(command, context) : PASS;
  }

  const pathField = FILE_TOOLS.get(tool);

  if (pathField !== undefined) {
    const written = input[pathField];

    return typeof written === 'string' && written !== ''
      ? judgeFileWrite(tool, written, context)
      : PASS;
  }

  const mcp = getMcpSkip(tool);

  return mcp === undefined ? PASS : {
    kind: 'skip',
    guard: mcp.guard,
    reason: guardReasons.skip(mcp.cause),
    command: `${ tool } ${ JSON.stringify(input) }`,
  };
}

// A file tool's write: refused through a dangling link (M17), with the real
// path as the retry; skipped in a place of credentials, with the tool and
// the path as written as the ready command, since its content may be a
// secret; else the files to copy before it.
function judgeFileWrite(tool: string, written: string, context: GuardContext): GuardVerdict {
  const home = toFullRealPath(context.home);
  const landing = toLanding(resolveFilePath(written, context.cwd, home));
  const { path } = landing;

  if (landing.kind === 'dangling') {
    return {
      kind: 'refuse',
      guard: 'no-backup',
      cause: 'not-literal',
      reason: toolReasons.danglingLink(path),
    };
  }

  if (isCredentialPath(path, home, toFullRealPath)) {
    return {
      kind: 'skip',
      guard: 'credentials',
      reason: guardReasons.skip(guardReasons.credentials.path(path)),
      command: `${ tool } ${ written }`,
    };
  }

  const place = { projectRoot: toFullRealPath(context.run.projectRoot), env: context.env };
  const paths = listBackupPaths(path, place);

  return paths.length === 0 ? PASS : { kind: 'backup', paths };
}

// The absolute path a file tool's path names: `~` and `~/...` lead to
// `home`, a relative path starts at `cwd`.
function resolveFilePath(written: string, cwd: string, home: string): string {
  if (written === HOME_MARK) {
    return home;
  }

  if (written.startsWith(HOME_PREFIX)) {
    return join(home, written.slice(HOME_PREFIX.length));
  }

  return isAbsolute(written) ? resolve(written) : resolve(cwd, written);
}

// Where a write lands: through every link to the file it points at, or at a
// new path where nothing is.
function toLanding(path: string): Landing {
  try {
    return { kind: 'path', path: realpathSync(path) };
  } catch {
    return { kind: isLink(path) ? 'dangling' : 'path', path: toRealPath(path) };
  }
}

function isLink(path: string): boolean {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
}
