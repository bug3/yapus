import { lstatSync, type Stats } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { getGit, type Git } from '../../../../shared/afk/restore/get-git.ts';

const NUL = '\0';
const CURRENT = '.';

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

// What stands in the way of the path: the path itself when it is a folder, or
// the file or link its nearest standing parent is; none otherwise.
function findStanding(top: string, path: string): string[] {
  const entry = findEntry(join(top, path));

  if (entry !== undefined) {
    return entry.isDirectory() ? [path] : [];
  }

  let parent = dirname(path);

  while (parent !== CURRENT && findEntry(join(top, parent)) === undefined) {
    parent = dirname(parent);
  }

  return parent === CURRENT || findEntry(join(top, parent))?.isDirectory() === true
    ? [] : [parent];
}

// The entry at the path, a link not followed; none where nothing stands or a
// parent is no folder.
function findEntry(path: string): Stats | undefined {
  try {
    return lstatSync(path);
  } catch {
    return undefined;
  }
}
