import { lstatSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { getGit, type Git } from '../../../../shared/afk/restore/get-git.ts';

const NUL = '\0';

// Why the undo may not restore the commit's files yet, or undefined: a
// folder stands where the commit has a file, or a file or a link where it has
// a folder, and git ignores something in it. The restore would delete it, and
// since git leaves it out of the state the undo records, no later undo could
// give it back. Changes nothing.
export function getIgnoredBlock(git: Git, commit: string): string | undefined {
  const top = getGit(resolve(git.cwd, git.run(['rev-parse', '--show-cdup'])));
  const missing = top.read([
    'diff', '--no-ext-diff', '--no-renames', '--name-only', '--diff-filter=DT', '-z', commit,
  ]).stdout.split(NUL).filter((path) => path !== '');
  const standing = new Set(missing.flatMap((path) => findStanding(top.cwd, path)));
  const block = [...standing].find((path) => top.read([
    '--literal-pathspecs', 'ls-files', '--others', '--ignored', '--exclude-standard', '-z', '--',
    path,
  ]).stdout !== '');

  return block === undefined
    ? undefined
    : `${ join(top.cwd, block) } holds files git ignores and stands where the restore puts other `
      + 'files, so the undo would delete them for good; move it away, then type /afk undo again; '
      + 'the undo changed nothing';
}

// What stands in the way of the path: the first entry from the top that is no
// folder where the path needs one, or the path itself when it is a folder;
// none otherwise. From the top, since a path below a link would be read
// behind it.
function findStanding(top: string, path: string): string[] {
  const names = path.split('/');
  const parents = names.slice(0, -1).map((name, index) =>
    [...names.slice(0, index), name].join('/'));

  for (const parent of parents) {
    const entry = lstatSync(join(top, parent), { throwIfNoEntry: false });

    if (entry?.isDirectory() !== true) {
      return entry === undefined ? [] : [parent];
    }
  }

  return lstatSync(join(top, path), { throwIfNoEntry: false })?.isDirectory() === true
    ? [path] : [];
}
