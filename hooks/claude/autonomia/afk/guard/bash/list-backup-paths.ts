import { lstatSync, readdirSync, type Stats } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { runGit } from '../../../../../shared/git/run-git.ts';

// Where a git run happens and which environment it takes: the root of the
// work tree whose files git tracks, in a run the run's work root.
export interface GitPlace {
  readonly projectRoot: string;
  readonly env: NodeJS.ProcessEnv;
}

// The words of a git clean: the options of git before `clean`, and the
// options and paths after it.
export interface GitClean {
  readonly lead: readonly string[];
  readonly args: readonly string[];
}

const NUL = '\0';

// git lists nothing under its own directory, which holds the restore point.
export const GIT_DIRECTORY = '.git';

// git translates the lines of git clean -n; the C locale keeps them English.
const C_LOCALE = { LC_ALL: 'C' } as const;
const PARENT = '..';
const DIRECTORY_MARK = '/';
const CLEAN_LINE = /^Would remove (.*)$/u;
const QUOTE = '"';
const CHANGE_DIRECTORY = '-C';
// git clean -n, with names written as they are instead of in octal.
const CLEAN_DRY_RUN: readonly string[] = ['-c', 'core.quotePath=false', 'clean', '-n'];
const INTERACTIVE_OPTIONS: readonly string[] = ['-i', '--interactive'];

// The files to copy before an absolute path is removed or replaced: none
// when it does not exist or is no file, link or directory; the path itself
// when it is a file or a link outside the project root or one git does not
// track; for a directory, every file under it outside the project root, or
// every file under it git does not track, ignored files included. A path
// under the project's .git counts as outside. A git run that fails throws.
export function listBackupPaths(path: string, place: GitPlace): readonly string[] {
  const stats = readStats(path);

  if (stats === undefined || !(stats.isFile() || stats.isSymbolicLink() || stats.isDirectory())) {
    return [];
  }

  const projectPath = getInsidePath(path, place.projectRoot);
  const inside = isUnderGit(projectPath) ? undefined : projectPath;

  if (stats.isDirectory()) {
    return inside === undefined ? listFiles(path) : listUntracked(inside, place);
  }

  return inside === undefined || !isTracked(inside, place) ? [path] : [];
}

// The files a git clean with the same options and paths would remove, as
// git clean -n lists them from `cwd`, each directory read as the files
// under it; none when git clean -n fails, as the git clean itself would.
export function listGitCleanPaths(
  clean: GitClean,
  cwd: string,
  place: GitPlace,
): readonly string[] {
  const args = clean.args.filter((arg) => !INTERACTIVE_OPTIONS.includes(arg));
  const run = runGit(
    [...clean.lead, ...CLEAN_DRY_RUN, ...args],
    cwd,
    { ...place.env, ...C_LOCALE },
  );

  const listedFrom = getGitDirectory(clean.lead, cwd);

  return run.status !== 0 ? [] : run.stdout.split('\n')
    .map((line) => CLEAN_LINE.exec(line)?.[1])
    .filter((listed) => listed !== undefined)
    .flatMap((listed) => listBackupPaths(resolve(listedFrom, unquote(listed)), place));
}

// The path relative to the project root when it lies inside it, `.` for the
// root itself; undefined outside.
export function getInsidePath(path: string, projectRoot: string): string | undefined {
  const inside = relative(projectRoot, path);

  if (inside === '') {
    return '.';
  }

  const isOutside = inside === PARENT || inside.startsWith(`${ PARENT }${ sep }`);

  return isOutside || isAbsolute(inside) ? undefined : inside;
}

function isUnderGit(inside: string | undefined): boolean {
  return inside === GIT_DIRECTORY || inside?.startsWith(`${ GIT_DIRECTORY }${ sep }`) === true;
}

// The directory git runs in: cwd moved by each -C of git's options.
function getGitDirectory(lead: readonly string[], cwd: string): string {
  return lead.reduce((directory, word, index) => (
    word === CHANGE_DIRECTORY && lead[index + 1] !== undefined
      ? resolve(directory, lead[index + 1] ?? '')
      : directory
  ), cwd);
}

function readStats(path: string): Stats | undefined {
  try {
    return lstatSync(path);
  } catch {
    return undefined;
  }
}

// Every file and link under a directory, links to directories not followed.
function listFiles(directory: string): readonly string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);

    return entry.isDirectory() ? listFiles(path) : [path];
  });
}

// The files under a directory of the project git does not track, ignored
// ones included; a repository nested in it is read as its files.
function listUntracked(inside: string, place: GitPlace): readonly string[] {
  return runReadingGit(['ls-files', '--others', '-z', '--', inside], place)
    .split(NUL)
    .filter((listed) => listed !== '')
    .flatMap((listed) => {
      const path = join(place.projectRoot, listed);

      return listed.endsWith(DIRECTORY_MARK) ? listFiles(path) : [path];
    });
}

function isTracked(inside: string, place: GitPlace): boolean {
  return runReadingGit(['ls-files', '-z', '--', inside], place) !== '';
}

function runReadingGit(args: readonly string[], place: GitPlace): string {
  const run = runGit(args, place.projectRoot, place.env);

  if (run.status !== 0) {
    const command = `git ${ args.join(' ') }`;

    throw new Error(`${ command } in ${ place.projectRoot }: exit ${ String(run.status) }`);
  }

  return run.stdout;
}

// A path git clean wrote in C quotes, for a name with a quote, a backslash or
// a control character; JSON reads the same escapes.
function unquote(listed: string): string {
  if (!listed.startsWith(QUOTE)) {
    return listed;
  }

  try {
    const parsed: unknown = JSON.parse(listed);

    return typeof parsed === 'string' ? parsed : listed;
  } catch {
    return listed;
  }
}
