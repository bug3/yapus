import { lstatSync, realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { StoredRow } from '../../../shared/afk/record/read-run-rows.ts';
import { RUN_FILES } from '../../../../shared/afk/get-run-directory.ts';
import type { Git } from '../../../../shared/afk/restore/get-git.ts';
import {
  getRemovedByRestore,
  type RulesAt,
} from '../../../../shared/afk/restore/restore-repository.ts';

// The directories under backups/ that hold what an undo overwrote start with
// this; the guard's copies lie outside them.
export const UNDO_DIRECTORY_PREFIX = 'undo_';

// git cat-file --batch-check's answer for an object it does not have ends
// with this.
export const MISSING_OBJECT = ' missing';

const PARENT = '..';
const IGNORE_FILE = '.gitignore';
// What git cat-file --batch-check gives in place of the type of a repository
// a tree holds nested in it.
const NESTED_REPOSITORY = 'submodule';
const NOT_ABSOLUTE = 'its recorded path is not absolute';
const COPY_GONE = 'its copy is gone';
const COPY_OUTSIDE = 'its copy lies outside the run\'s backups directory';
const COPY_NOT_COPYABLE = 'its copy is neither a file nor a link';
const NOT_RECORDED = 'it is to be removed, and no backup row of this run names it';

// A file to put back: its real path, as the backup row recorded it, and the
// copy of the content it gets, or no copy when the file is to be removed,
// since it did not exist.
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

// A file the undo does not put back, and why.
export interface Skipped {
  readonly original: string;
  readonly reason: string;
}

export interface BackupsToRestore {
  readonly backups: readonly Backup[];
  // The copies of .gitignore files the commit lacks, for restoreRepository.
  readonly lost: RulesAt['lost'];
  readonly skipped: readonly Skipped[];
}

// The files an undo puts back from the backup rows of the source's copies:
// for each original its first row, which holds its content before the run,
// or the undo, first changed it, and each file the source's undo found
// absent. An original inside the repository whose path the commit holds is
// left out, since the restore of the working tree brings it back as it was,
// and so is one the run created there, which that restore leaves absent.
// The run directory may hold what someone planted, so a file is skipped, with
// its reason, when its recorded path is not absolute, when its copy is gone,
// is neither a file nor a link, or lies in a directory whose real path is
// outside the run's backups/, or when it is to be removed and no backup row
// of this run names it.
export function getBackupsToRestore(git: Git, source: BackupSource): BackupsToRestore {
  const rows = source.rows.flatMap((row) => getRowBackup(source, row));
  const recorded = new Set(rows.map(({ original }) => original));
  const fromSource = rows.filter((row) => isFromSource(source, row.copy));
  const firstRows = [...Map.groupBy(fromSource, ({ original }) => original).values()]
    .flatMap((group) => group.slice(0, 1));
  const absent = source.from?.absent ?? [];
  const candidates: readonly Backup[] = [
    ...firstRows,
    ...absent.filter((original) => recorded.has(original))
      .map((original) => ({ original, copy: undefined })),
  ];
  const { covered, lost } = getCoveredOriginals(git, source, candidates);
  const checked = candidates
    .filter(({ original }) => !covered.has(original))
    .map((backup) => ({ backup, reason: getBackupRefusal(source, backup) }));

  return {
    backups: checked.flatMap(({ backup, reason }) => reason === undefined ? [backup] : []),
    lost,
    skipped: [
      ...checked.flatMap(({ backup, reason }) =>
        reason === undefined ? [] : [{ original: backup.original, reason }]),
      ...absent.filter((original) => !recorded.has(original))
        .map((original) => ({ original, reason: NOT_RECORDED })),
    ],
  };
}

// The original and the copy of a backup row, as a list of one.
function getRowBackup(source: BackupSource, row: StoredRow): readonly Backup[] {
  const { original, copy } = row.fields;

  return row.kind === 'backup' && typeof original === 'string' && typeof copy === 'string'
    ? [{ original, copy: resolve(source.runDirectory, copy) }]
    : [];
}

// Whether the copy lies in the source's undo directory, or, for the guard's
// copies, in no undo directory, as its path is written.
function isFromSource(source: BackupSource, copy: string | undefined): boolean {
  if (copy === undefined) {
    return false;
  }

  const [top = ''] = relative(join(source.runDirectory, RUN_FILES.backups), copy).split(sep);

  return source.from === undefined
    ? !top.startsWith(UNDO_DIRECTORY_PREFIX)
    : top === source.from.backups;
}

// Why the backup is not put back; undefined when it may be.
function getBackupRefusal(source: BackupSource, backup: Backup): string | undefined {
  if (!isAbsolute(backup.original)) {
    return NOT_ABSOLUTE;
  }

  if (backup.copy === undefined) {
    return undefined;
  }

  const copy = lstatSync(backup.copy, { throwIfNoEntry: false });

  if (copy === undefined) {
    return COPY_GONE;
  }

  if (!copy.isFile() && !copy.isSymbolicLink()) {
    return COPY_NOT_COPYABLE;
  }

  // The copy itself may be a link the guard copied as a link, so the real
  // path of its directory is what must lie inside backups/, which must not
  // be a link itself.
  const directory = findRealPath(dirname(backup.copy));
  const runDirectory = findRealPath(source.runDirectory);
  const backups = runDirectory === undefined ? undefined : join(runDirectory, RUN_FILES.backups);

  return backups !== undefined && directory !== undefined
    && (directory === backups || directory.startsWith(`${ backups }${ sep }`))
    ? undefined
    : COPY_OUTSIDE;
}

function findRealPath(path: string): string | undefined {
  try {
    return realpathSync(path);
  } catch {
    return undefined;
  }
}

// The originals inside the repository that the restore of the working tree
// brings back as the commit holds them: those whose path the commit holds,
// and those it lacks that lie in no repository the commit holds nested and
// that getRemovedByRestore names among the guard's copies, since the commit
// holds every such file that existed, so the run created them. With them, as
// lost, the copies of the .gitignore files the commit lacks. A backup row
// records the real path of its original, so the repository's top is taken by
// its real path too.
function getCoveredOriginals(
  git: Git,
  source: BackupSource,
  backups: readonly Backup[],
): { readonly covered: ReadonlySet<string>; readonly lost: RulesAt['lost'] } {
  const top = realpathSync(resolve(source.projectRoot, git.run(['rev-parse', '--show-cdup'])));
  const inside = backups.flatMap(({ original, copy }) => {
    const path = relative(top, resolve(original));
    const isInside = path !== '' && path.split(sep)[0] !== PARENT && !isAbsolute(path)
      && !path.includes('\n');

    return isInside ? [{ original, copy, path }] : [];
  });
  const types = getObjectTypes(git, source.commit, inside.flatMap(({ path }) =>
    [path, ...getParents(path)]));
  const lacked = inside.filter(({ path }) => types.get(path) === undefined
    && !getParents(path).some((parent) => types.get(parent) === NESTED_REPOSITORY));
  // The copy is the file of the commit's time, also when another stands there.
  const lost = lacked.flatMap(({ original, copy, path }) =>
    basename(path) === IGNORE_FILE && copy !== undefined
      && lstatSync(copy, { throwIfNoEntry: false })?.isFile() === true
      && getBackupRefusal(source, { original, copy }) === undefined ? [{ path, copy }] : []);
  // An undo copied only files that stood in the state it replaced.
  const removed = source.from === undefined
    ? getRemovedByRestore(git, { commit: source.commit, lost }, lacked.map(({ path }) => path))
    : new Set<string>();

  const covered = new Set([
    ...inside.filter(({ path }) => types.get(path) !== undefined),
    ...lacked.filter(({ path }) => removed.has(path)),
  ].map(({ original }) => original));

  return { covered, lost };
}

// The directories above path, relative to the same top, nearest the top
// first.
function getParents(path: string): readonly string[] {
  const names = path.split(sep);

  return names.slice(0, -1).map((name, index) => [...names.slice(0, index), name].join(sep));
}

// The type of each path the commit holds, asked of git cat-file in one call;
// a path it lacks has none.
function getObjectTypes(
  git: Git,
  commit: string,
  paths: readonly string[],
): ReadonlyMap<string, string> {
  const unique = [...new Set(paths)];

  if (unique.length === 0) {
    return new Map();
  }

  const objects = unique.map((path) => `${ commit }:${ path }`);
  const answers = git.run(['cat-file', '--batch-check'], {
    input: objects.map((object) => `${ object }\n`).join(''),
  }).split('\n');

  return new Map(unique.flatMap((path, index) => {
    const answer = answers[index] ?? '';

    return answer === `${ objects[index] ?? '' }${ MISSING_OBJECT }`
      ? []
      : [[path, answer.split(' ')[1] ?? ''] as const];
  }));
}
