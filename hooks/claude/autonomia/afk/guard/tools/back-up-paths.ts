import {
  constants,
  copyFileSync,
  lstatSync,
  mkdirSync,
  readlinkSync,
  symlinkSync,
  type Stats,
} from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { appendRunRow } from '../../record/append-run-row.ts';
import { RUN_FILES } from '../../../../shared/afk/state/get-run-directory.ts';
import type { GuardVerdict } from '../bash/get-bash-verdict.ts';
import { guardReasons } from '../bash/guard-reasons.ts';
import { toolReasons } from './tool-reasons.ts';

// The copies made before a step, as the numbers of their backup rows, or the
// guard's refusal when they would pass the limit.
export type BackupOutcome =
  | { readonly kind: 'copied'; readonly rows: readonly number[] }
  | Extract<GuardVerdict, { kind: 'refuse' }>;

interface Original {
  readonly path: string;
  readonly copy: string;
  readonly stats: Stats;
}

const BYTES_PER_MEGABYTE = 1000 * 1000;
const LIMIT_MEGABYTES = 100;
const EXISTS = 'EEXIST';

// Copies each absolute path of a guard's backup verdict into the run's
// backups/ under its absolute path, a link as a link, and writes a backup
// row for each, timed at the ISO time. A path the run already holds keeps
// its copy, which has the content from before the run changed it: the copy
// is created only where none is, so of two steps that back up one path at
// once, one copies and writes the row and the other leaves it. A path that
// no longer exists or is no file or link is not copied. Copies of more than
// 100 MB for one step are refused, cause `size`, and nothing is copied. A
// copy that fails throws. Limit: a step that dies between its copy and its
// row leaves a copy with no row.
export function backUpPaths(
  paths: readonly string[],
  runDirectory: string,
  time: string,
): BackupOutcome {
  const backups = join(runDirectory, RUN_FILES.backups);
  const originals = [...new Set(paths)]
    .map((path) => readOriginal(path, join(backups, path)))
    .filter((original) => original !== undefined)
    .filter(({ copy }) => !isCopied(copy, backups));
  const bytes = originals.reduce((sum, { stats }) => sum + stats.size, 0);

  if (bytes > LIMIT_MEGABYTES * BYTES_PER_MEGABYTE) {
    const megabytes = Math.ceil(bytes / BYTES_PER_MEGABYTE);

    return {
      kind: 'refuse',
      guard: 'no-backup',
      cause: 'size',
      reason: guardReasons.skip(toolReasons.size(megabytes, LIMIT_MEGABYTES)),
    };
  }

  const rows: number[] = [];

  for (const { path, copy, stats } of originals) {
    if (copyOriginal(path, copy, stats)) {
      rows.push(appendRunRow(runDirectory, {
        kind: 'backup',
        original: path,
        copy,
        bytes: stats.size,
      }, time));
    }
  }

  return { kind: 'copied', rows };
}

function readOriginal(path: string, copy: string): Original | undefined {
  const stats = readEntry(path);

  return stats !== undefined && (stats.isFile() || stats.isSymbolicLink())
    ? { path, copy, stats }
    : undefined;
}

// Whether the run holds the path's content from before it changed: its copy
// exists, or a copy of a file or a link stands where a directory above it
// would be, so the path below it came after the run changed it (a linked
// package the run replaced by a directory). The look stops at the first
// entry that is no directory and never goes through a link.
function isCopied(copy: string, backups: string): boolean {
  const entries = relative(backups, copy).split(sep).reduce<readonly string[]>(
    (above, name) => [...above, join(above.at(-1) ?? backups, name)],
    [],
  );
  const end = entries.find((entry) => readEntry(entry)?.isDirectory() !== true);

  return end === undefined || readEntry(end) !== undefined;
}

// Creates the copy where none is; false when another step created it first.
function copyOriginal(path: string, copy: string, stats: Stats): boolean {
  mkdirSync(dirname(copy), { recursive: true });

  try {
    if (stats.isSymbolicLink()) {
      symlinkSync(readlinkSync(path), copy);
    } else {
      copyFileSync(path, copy, constants.COPYFILE_EXCL);
    }
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === EXISTS) {
      return false;
    }

    throw error;
  }

  return true;
}

function readEntry(path: string): Stats | undefined {
  try {
    return lstatSync(path);
  } catch {
    return undefined;
  }
}
