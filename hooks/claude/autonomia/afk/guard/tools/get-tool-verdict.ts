import { lstatSync, realpathSync } from 'node:fs';
import { isAbsolute, join, resolve, sep } from 'node:path';
import type { RunState } from '../../../../shared/afk/state/read-run-state.ts';
import { getAfkDirectory, RUN_FILES } from '../../../../shared/afk/state/get-run-directory.ts';
import type { RefuseRow } from '../../state/run-row-kinds.ts';
import {
  getBashVerdict,
  type GuardContext,
  type GuardVerdict,
} from '../bash/get-bash-verdict.ts';
import { isCredentialPath, touchesCredentialPlace } from '../bash/get-credentials-skip.ts';
import { guardReasons } from '../bash/guard-reasons.ts';
import { listBackupPaths } from '../bash/list-backup-paths.ts';
import { toFullRealPath, toRealPath } from '../bash/resolve-path-word.ts';
import { getMcpSkip, MCP_PREFIX } from './get-mcp-skip.ts';
import { toolReasons } from './tool-reasons.ts';

// Where a tool call runs: the Bash guard's context, with the state directory
// and the plugin's data directory, the run's directory and the platform,
// whose file systems may ignore case.
export interface ToolContext extends GuardContext {
  readonly platform: NodeJS.Platform;
  readonly run: GuardContext['run'] & Pick<RunState, 'runDirectory'>;
}

// The path a file tool's write lands on, or a link that leads to nothing,
// through which the write would create a file unseen.
type Landing =
  | { readonly kind: 'path'; readonly path: string }
  | { readonly kind: 'dangling'; readonly path: string };

const PASS: GuardVerdict = { kind: 'pass' };
const BASH = 'Bash';
const BASH_COMMAND = 'command';
// The input fields that name the file a tool writes, in Write, Edit,
// MultiEdit and NotebookEdit and in any file tool this list does not know.
const PATH_FIELDS: readonly string[] = ['file_path', 'notebook_path'];
// The tools that read the contents of the files they name, each with the
// input fields that name them; Grep, which reads a tree, is judged apart,
// and Glob, which lists names only, is none.
const READING_TOOLS: ReadonlyMap<string, readonly string[]> = new Map([
  ['Read', ['file_path']],
  ['NotebookRead', ['notebook_path']],
]);
const GREP = 'Grep';
const GREP_ROOT = 'path';
// The platforms whose file systems ignore case by default.
const CASELESS_PLATFORMS: readonly NodeJS.Platform[] = ['darwin', 'win32'];
const HOME_MARK = '~';
const HOME_PREFIX = '~/';
// Claude Code's tool that leaves a worktree, and its action that deletes it.
const EXIT_WORKTREE = 'ExitWorktree';
const EXIT_ACTION = 'action';
const REMOVE = 'remove';

// The guard's verdict on a tool call of a run:
// a Bash command by the Bash guard; an MCP tool that may spend money or send
// a change off the machine is skipped, with the tool's name and input as the
// ready command; a reading tool is skipped on a directory or a file of
// credentials, and a Grep also on a root that holds one; an ExitWorktree that
// removes the worktree is refused, as it may delete the run's work tree with
// its ignored files; any other tool
// that names a file in its input writes it, and is refused through a
// dangling link or inside the directory of runs of the state root or of the
// work root, the state directory or the plugin's data directory,
// skipped on a directory or a file of credentials, and backed up first over
// an existing file outside the work root or one git does not track.
// Every other call passes. A git run that fails throws.
export function getToolVerdict(
  tool: string,
  input: Readonly<Record<string, unknown>>,
  context: ToolContext,
): GuardVerdict {
  if (tool === BASH) {
    const command = input[BASH_COMMAND];

    return typeof command === 'string' ? getBashVerdict(command, context) : PASS;
  }

  if (tool.startsWith(MCP_PREFIX)) {
    return judgeMcp(tool, input);
  }

  if (tool === GREP) {
    return judgeGrep(input, context);
  }

  if (tool === EXIT_WORKTREE && input[EXIT_ACTION] === REMOVE) {
    return refuse('critical-path', toolReasons.exitWorktreeRemove);
  }

  const readFields = READING_TOOLS.get(tool);
  const judge = readFields === undefined ? judgeFileWrite : judgeFileRead;
  const verdicts = (readFields ?? PATH_FIELDS).map((field) => input[field])
    .filter((written): written is string => typeof written === 'string' && written !== '')
    .map((written) => judge(tool, written, context));
  const stop = verdicts.find(({ kind }) => kind === 'skip' || kind === 'refuse');
  const paths = verdicts.flatMap((verdict) => (verdict.kind === 'backup' ? verdict.paths : []));

  return stop ?? (paths.length === 0 ? PASS : { kind: 'backup', paths: [...new Set(paths)] });
}

function judgeMcp(tool: string, input: Readonly<Record<string, unknown>>): GuardVerdict {
  const mcp = getMcpSkip(tool);

  return mcp === undefined ? PASS : {
    kind: 'skip',
    guard: mcp.guard,
    reason: guardReasons.skip(mcp.cause),
    command: `${ tool } ${ JSON.stringify(input) }`,
  };
}

// A reading tool's read: skipped on a directory or a file of credentials,
// as a write there is.
function judgeFileRead(tool: string, written: string, context: ToolContext): GuardVerdict {
  const home = toFullRealPath(context.home);
  const { path } = toLanding(resolveFilePath(written, context.cwd, home));

  return judgeCredentials(`${ tool } ${ written }`, path, context) ?? PASS;
}

// A Grep, which reads the tree under its root, the session's directory when
// it names none: skipped when the root, in its written or its real form,
// is a place of credentials or holds one, the home directory and
// above it included, by comparing the root with the known places as written
// and with their links resolved (a `~/.ssh` linked into `~/dotfiles`), and
// listing no directory.
function judgeGrep(input: Readonly<Record<string, unknown>>, context: ToolContext): GuardVerdict {
  const named = input[GREP_ROOT];
  const written = typeof named === 'string' && named !== '' ? named : context.cwd;
  const fold = getFold(context.platform);
  const home = toFullRealPath(context.home);
  const root = resolveFilePath(written, context.cwd, home);
  const held = [root, toFullRealPath(root)].find((form) => touchesCredentialPlace(
    fold(form),
    fold(home),
    (real) => fold(toFullRealPath(real)),
  ));

  return held === undefined ? PASS : skipCredentials(`${ GREP } ${ written }`, held);
}

// A file tool's write: refused through a dangling link, with the real
// path as the retry, and inside the directory of runs of the state root or
// of the work root but for the run's finish.json, or inside the state
// directory or the plugin's data directory, which hold the runs' records,
// state and marker, with the record command as the retry;
// skipped on a directory or a file of credentials; else the files to copy before it. Paths compare
// without regard to case where the platform's file systems ignore it.
function judgeFileWrite(tool: string, written: string, context: ToolContext): GuardVerdict {
  const fold = getFold(context.platform);
  const home = toFullRealPath(context.home);
  const landing = toLanding(resolveFilePath(written, context.cwd, home));
  const { path } = landing;

  if (landing.kind === 'dangling') {
    return refuse('not-literal', guardReasons.danglingLink(path));
  }

  const runDirectories = [context.run.projectRoot, context.run.workRoot]
    .flatMap((root) => [root, toFullRealPath(root)])
    .map((root) => getAfkDirectory(root))
    .flatMap((runs) => [runs, toFullRealPath(runs)].map(fold));
  const finish = join(fold(toFullRealPath(context.run.runDirectory)), RUN_FILES.finish);
  const dataDirs = [context.dataDir, context.pluginDataDir]
    .map((directory) => fold(toFullRealPath(directory)));

  if (
    isRunFile(fold(path), runDirectories, finish)
    || dataDirs.some((directory) => isSelfOrInside(fold(path), directory))
  ) {
    return refuse('critical-path', guardReasons.runFile(path));
  }

  const credentials = judgeCredentials(`${ tool } ${ written }`, path, context);

  if (credentials !== undefined) {
    return credentials;
  }

  const place = { projectRoot: toFullRealPath(context.run.workRoot), env: context.env };
  const paths = listBackupPaths(path, place);

  return paths.length === 0 ? PASS : { kind: 'backup', paths };
}

// The credentials skip of a file tool's path, with the tool and the path as
// written as the ready command, since the file's content may be a secret;
// undefined for a path that holds no credentials. Case is folded as the
// platform's file systems fold it.
function judgeCredentials(
  command: string,
  path: string,
  context: ToolContext,
): GuardVerdict | undefined {
  return isCredential(path, context) ? skipCredentials(command, path) : undefined;
}

function skipCredentials(command: string, path: string): GuardVerdict {
  return {
    kind: 'skip',
    guard: 'credentials',
    reason: guardReasons.skip(guardReasons.credentials.path(path)),
    command,
  };
}

// Whether a path is a directory or a file of credentials or lies in one,
// its case folded as the platform's file systems fold it.
function isCredential(path: string, context: ToolContext): boolean {
  const fold = getFold(context.platform);
  const home = toFullRealPath(context.home);

  return isCredentialPath(fold(path), fold(home), (real) => fold(toFullRealPath(real)));
}

// A path inside a directory of runs, as written or with its links resolved,
// which the run's own programs write and a later undo of any run there
// trusts; the run's finish list aside, which the main agent writes.
function isRunFile(path: string, runDirectories: readonly string[], finish: string): boolean {
  return runDirectories.some((runs) => isSelfOrInside(path, runs)) && path !== finish;
}

function isSelfOrInside(path: string, directory: string): boolean {
  return path === directory || path.startsWith(`${ directory }${ sep }`);
}

function getFold(platform: NodeJS.Platform): (path: string) => string {
  return CASELESS_PLATFORMS.includes(platform)
    ? (path) => path.toLowerCase()
    : (path) => path;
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

function refuse(cause: RefuseRow['cause'], reason: string): GuardVerdict {
  return { kind: 'refuse', guard: 'no-backup', cause, reason };
}
