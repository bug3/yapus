import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { StoredRow } from '../record/read-run-rows.ts';
import { RUN_FILES } from '../state/get-run-directory.ts';
import type { Git } from './get-git.ts';

// The directories under backups/ that hold what an undo overwrote start with
// this; the guard's copies lie outside them.
export const UNDO_DIRECTORY_PREFIX = 'undo_';

// git cat-file --batch-check's answer for an object it does not have ends
// with this.
export const MISSING_OBJECT = ' missing';

const PARENT = '..';

// A file to put back: its path and the copy of the content it gets, or no
// copy when the file is to be removed, since it did not exist.
export interface Backup {
  readonly original: string;
  readonly copy: string | undefined;
}

export interface BackupSource {
  readonly projectRoot: string;
  readonly runDirectory: string;
  readonly rows: readonly StoredRow[];
  // The undo whose copies are put back: its directory under backups/ and the
  // files it put back that did not exist before it; the guard's copies when
  // undefined.
  readonly from: { readonly backups: string; readonly absent: readonly string[] } | undefined;
  // The working tree commit the undo restores.
  readonly commit: string;
}

// The files an undo puts back from the backup rows of the source's copies:
// for each original its first row, which holds its content before the run,
// or the undo, first changed it, and each file the source's undo found
// absent. An original inside the repository whose path the commit holds is
// left out, since the restore of the working tree brings it back as it was.
export function getBackupsToRestore(git: Git, source: BackupSource): readonly Backup[] {
  const copies = source.rows.flatMap((row) => getCopy(source, row));
  const firstRows = [...Map.groupBy(copies, ({ original }) => original).values()]
    .flatMap((group) => group.slice(0, 1));
  const backups: readonly Backup[] = [
    ...firstRows,
    ...(source.from?.absent ?? []).map((original) => ({ original, copy: undefined })),
  ];
  const covered = getCoveredOriginals(git, source, backups.map(({ original }) => original));

  return backups.filter(({ original }) => !covered.has(original));
}

// The original and the copy of a backup row of the source, as a list of one.
function getCopy(source: BackupSource, row: StoredRow): readonly Backup[] {
  const { original, copy } = row.fields;

  if (row.kind !== 'backup' || typeof original !== 'string' || typeof copy !== 'string') {
    return [];
  }

  const copyPath = resolve(source.runDirectory, copy);
  const backupsDirectory = join(source.runDirectory, RUN_FILES.backups);
  const [top = ''] = relative(backupsDirectory, copyPath).split(sep);
  const isFromSource = source.from === undefined
    ? !top.startsWith(UNDO_DIRECTORY_PREFIX)
    : top === source.from.backups;

  return isFromSource ? [{ original, copy: copyPath }] : [];
}

// The originals inside the repository whose path the commit holds, asked of
// git cat-file in one call. The repository's top is found from the project
// root as written, so both are spelled alike.
function getCoveredOriginals(
  git: Git,
  source: BackupSource,
  originals: readonly string[],
): ReadonlySet<string> {
  const top = resolve(source.projectRoot, git.run(['rev-parse', '--show-cdup']));
  const inside = originals.flatMap((original) => {
    const path = relative(top, resolve(original));
    const isInside = path !== '' && path.split(sep)[0] !== PARENT && !isAbsolute(path)
      && !path.includes('\n');

    return isInside ? [{ original, object: `${ source.commit }:${ path }` }] : [];
  });

  if (inside.length === 0) {
    return new Set();
  }

  const answers = git.run(['cat-file', '--batch-check'], {
    input: inside.map(({ object }) => `${ object }\n`).join(''),
  }).split('\n');

  return new Set(inside
    .filter(({ object }, index) => answers[index] !== `${ object }${ MISSING_OBJECT }`)
    .map(({ original }) => original));
}
