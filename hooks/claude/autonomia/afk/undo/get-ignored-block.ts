import { existsSync, lstatSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { getGit, type Git } from '../../../../shared/afk/restore/get-git.ts';
import { getListedPath } from './get-listed-path.ts';

const NUL = '\0';
// How a line of git diff --raw opens when the commit has a nested repository
// at the path.
const NESTED = ':160000 ';
// How a line of git ls-files --stage opens for one the index holds.
const NESTED_ENTRY = '160000 ';

// A path of the commit that the working tree does not have as the commit
// does, and whether the commit has a nested repository there.
interface Missing {
  readonly path: string;
  readonly isNested: boolean;
}

// Why the undo may not restore the commit's files yet, or undefined: a
// folder stands where the commit has a file, or a file or a link where it has
// a folder, and it holds something git ignores or a repository of its own.
// The restore would delete it, and since the state the undo records has none
// of the first and only the commit id of the second, no later undo could give
// it back. Changes nothing.
export function getIgnoredBlock(git: Git, commit: string): string | undefined {
  const top = getGit(resolve(git.cwd, git.run(['rev-parse', '--show-cdup'])));
  const standing = new Set(
    readMissing(top, commit).flatMap((missing) => findStanding(top.cwd, missing)),
  );

  for (const path of standing) {
    const held = getUnrecorded(top, path);

    if (held !== undefined) {
      return `${ join(top.cwd, path) } holds ${ held } and stands where the restore puts other `
        + 'files, so the undo would delete it for good; move it away, then type /afk undo again; '
        + 'the undo changed nothing';
    }
  }

  return undefined;
}

// What the path holds that the state the undo records lacks, or undefined.
function getUnrecorded(top: Git, path: string): string | undefined {
  const list = (options: readonly string[]): readonly string[] => top.read([
    '--literal-pathspecs', 'ls-files', ...options, '-z', '--', path,
  ]).stdout.split(NUL).filter((line) => line !== '');

  if (list(['--others', '--ignored', '--exclude-standard']).length > 0) {
    return 'files git ignores';
  }

  // Git names a repository it does not track by its folder, with a slash.
  const repositories = [
    ...list(['--others']).filter((line) => line.endsWith('/')),
    ...list(['--stage']).filter((line) => line.startsWith(NESTED_ENTRY))
      .map((line) => line.slice(line.indexOf('\t') + 1)),
  ];

  return repositories.some((repository) => existsSync(join(top.cwd, repository, '.git')))
    ? 'a repository of its own' : undefined;
}

// Git writes a line and then its path, each ended by a NUL.
function readMissing(top: Git, commit: string): readonly Missing[] {
  const fields = top.read([
    'diff', '--no-ext-diff', '--no-renames', '--raw', '--diff-filter=DT', '-z', commit,
  ]).stdout.split(NUL);

  return fields.flatMap((path, index) => index % 2 === 0
    ? [] : [{ path, isNested: fields[index - 1]?.startsWith(NESTED) === true }]);
}

// What stands in the way of the path: the first entry from the top that is no
// folder where the path needs one, or the path itself when it is a folder,
// which git leaves as it is where the commit has a nested repository; none
// otherwise. From the top, since a path below a link would be read behind it,
// and by the name it stands under (getListedPath), which git asks for.
function findStanding(top: string, { path, isNested }: Missing): string[] {
  const names = path.split('/');
  const parents = names.slice(0, -1).map((name, index) =>
    [...names.slice(0, index), name].join('/'));

  for (const parent of parents) {
    const entry = lstatSync(join(top, parent), { throwIfNoEntry: false });

    if (entry?.isDirectory() !== true) {
      return entry === undefined ? [] : [getListedPath(top, parent)];
    }
  }

  const entry = lstatSync(join(top, path), { throwIfNoEntry: false });

  return !isNested && entry?.isDirectory() === true ? [getListedPath(top, path)] : [];
}
