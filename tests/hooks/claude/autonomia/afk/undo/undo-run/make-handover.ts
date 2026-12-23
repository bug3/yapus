import assert from 'node:assert/strict';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import type { TestContext } from 'node:test';
import {
  appendRunRow,
} from '../../../../../../../hooks/claude/autonomia/afk/record/append-run-row.ts';
import { readRunRows } from '../../../../../../../hooks/claude/shared/afk/record/read-run-rows.ts';
import {
  getRestorePointRef,
} from '../../../../../../../hooks/claude/autonomia/afk/restore-point/get-restore-point-ref.ts';
import {
  recordRestorePoint,
} from '../../../../../../../hooks/shared/afk/restore/record-restore-point.ts';
import {
  writeRestorePoint,
} from '../../../../../../../hooks/shared/afk/restore/write-restore-point.ts';
import {
  addRunToIndex,
} from '../../../../../../../hooks/claude/shared/afk/run-index/read-run-index.ts';
import { getTreeStamp } from '../../../../../../../hooks/shared/afk/restore/get-tree-stamp.ts';
import {
  undoRun,
  type UndoOutcome,
} from '../../../../../../../hooks/claude/autonomia/afk/undo/undo-run.ts';
import { makeTempDir } from '../../../../../../helpers/make-temp-dir.ts';
import { runGit } from '../../../../../../helpers/run-git.ts';
import { type AfkRun, makeAfkRun } from '../../../../shared/afk/helpers/make-afk-run.ts';

export const FIRST_UNDO = '2026-11-30T22:00:00.000Z';

export const SECOND_UNDO = '2026-11-30T22:00:01.000Z';

export const THIRD_UNDO = '2026-11-30T22:00:02.000Z';

export const FIRST_UNDO_DIRECTORY = 'undo_2026-11-30T22-00-00Z';

const ROW_TIME = '2026-11-30T21:00:00.000Z';

// An object id git does not have.
export const PRUNED = 'f'.repeat(40);

export const ASKING_SESSION = 'asking-session';

export const NOT_RECORDED = 'it is to be removed, and no backup row of this run names it';

// The identity of a commit in a nested repository, which the runner of the CI
// cannot derive from its account and the isolated git config does not give.
export const NESTED_IDENTITY = [
  '-c', 'user.name=yapus test', '-c', 'user.email=test@example.invalid',
];

export const FILES = [
  { path: '.gitignore', text: '*.log\n' },
  { path: 'tracked.md', text: 'handover\n' },
  { path: 'kept.md', text: 'handover\n' },
];

// Runs a test only where a file answers to its name in another letter case, as
// on the volumes of macOS by default.
export const CASELESS = { skip: !existsSync(import.meta.filename.toUpperCase()) };

interface Handover {
  readonly run: AfkRun;
  readonly ignored: string;
  readonly outside: string;
}

interface Backup {
  readonly original: string;
  readonly copy: string;
}

interface Snapshot {
  readonly refs: string;
  readonly branch: string;
  readonly index: string;
  readonly stamp: string;
  readonly ignored: string;
  readonly outside: string;
}

// A tag release at the handover.
export function tagRelease(root: string): void {
  runGit(['tag', 'release'], root);
}

// The run deletes the tag release and makes release/v2, so that a ref of one
// state is a directory of the other's.
export function moveRelease(handover: Handover): void {
  runGit(['tag', '--delete', 'release'], handover.run.projectRoot);
  runGit(['tag', 'release/v2'], handover.run.projectRoot);
}

// A repository at the handover of an ended run of SESSION_ID, or an active
// one: a staged change, an untracked file, an ignored file, a tag, a file
// outside the project, what prepare adds in the project root, and the
// restore point recorded with its refs.json.
export function makeHandover(
  t: TestContext,
  isEnded = true,
  prepare: (root: string) => void = () => undefined,
): Handover {
  const endedAt = new Date().toISOString();
  const run = makeAfkRun(t, {
    files: FILES,
    state: isEnded ? { endedAt, endReason: 'off' } : {},
  });
  const root = run.projectRoot;

  addRunToIndex(run.dataDir, { runDirectory: run.state.runDirectory, runId: run.state.runId });

  // A backup row records the real path of its original.
  const ignored = join(realpathSync(root), 'cache.log');
  const outside = join(realpathSync(makeTempDir(t)), 'outside.txt');

  runGit(['tag', 'v1'], root);
  writeFileSync(join(root, 'tracked.md'), 'staged\n');
  runGit(['add', 'tracked.md'], root);
  writeFileSync(join(root, 'notes.md'), 'notes\n');
  writeFileSync(join(root, 'draft.md'), 'draft\n');
  writeFileSync(ignored, 'handover log\n');
  writeFileSync(outside, 'outside handover\n');
  prepare(root);
  writeRestorePoint(
    run.state.runDirectory,
    recordRestorePoint(root, getRestorePointRef(run.state.runId)),
  );

  return { run, ignored, outside };
}

// What the run does: a branch with two commits, one deleting a tracked file;
// a new tag; a new untracked file; the untracked draft deleted, the ignored
// file overwritten and the outside file overwritten twice, each after a
// backup as the guard makes it.
export function workAsTheRun(handover: Handover): void {
  const root = handover.run.projectRoot;

  runGit(['checkout', '--quiet', '-b', 'feat/afk-work'], root);
  runGit(['add', '--all'], root);
  runGit(['commit', '--quiet', '--message', 'work'], root);
  runGit(['rm', '--quiet', 'kept.md'], root);
  runGit(['commit', '--quiet', '--message', 'delete'], root);
  runGit(['tag', 'v2'], root);
  writeFileSync(join(root, 'new.md'), 'new\n');
  backUp(handover, join(realpathSync(root), 'draft.md'));
  rmSync(join(root, 'draft.md'));
  backUp(handover, handover.ignored);
  writeFileSync(handover.ignored, 'run log\n');
  backUp(handover, handover.outside);
  writeFileSync(handover.outside, 'outside run\n');
  backUp(handover, handover.outside);
  writeFileSync(handover.outside, 'outside run again\n');
}

export function readText(path: string): string {
  return readFileSync(path, 'utf8');
}

// Makes vendor/, a repository of its own with one commit, in the directory.
export function nestVendor(directory: string): void {
  const vendor = join(directory, 'vendor');

  mkdirSync(vendor);
  writeFileSync(join(vendor, 'lib.c'), 'nested\n');
  runGit(['init', '--quiet'], vendor);
  runGit(['add', 'lib.c'], vendor);
  runGit([...NESTED_IDENTITY, 'commit', '--quiet', '--message', 'nested'], vendor);
}

// Copies the file into backups/ under its absolute path, numbered by its
// row, with a backup row, as the guard does before a change.
export function backUp(handover: Handover, original: string): void {
  const { runDirectory } = handover.run.state;
  const rows = readBackupRows(runDirectory).length;
  const copy = join(runDirectory, 'backups', String(rows), original);

  mkdirSync(dirname(copy), { recursive: true });
  copyFileSync(original, copy);
  appendRunRow(runDirectory, {
    kind: 'backup',
    original,
    copy,
    bytes: readFileSync(original).length,
  }, ROW_TIME);
}

// Does the run's work, then an undo that a reference-transaction hook stops
// when it moves its refs to end/, after it changed the repository.
export function stopUndo(t: TestContext, handover: Handover): void {
  const marker = refuseRefs(t, handover.run.projectRoot, '/end/');

  workAsTheRun(handover);
  assert.throws(() => undo(handover, FIRST_UNDO), /update-ref/u);
  rmSync(marker);
}

// Makes a reference-transaction hook of the repository refuse every ref
// transaction with a line "<old> <new> <ref>" that the extended pattern
// matches, while the marker file it returns exists.
export function refuseRefs(t: TestContext, root: string, pattern: string): string {
  const hooks = makeTempDir(t);
  const marker = join(hooks, 'refuse');

  writeFileSync(join(hooks, 'reference-transaction'), '#!/bin/sh\n'
    + `[ "$1" = prepared ] && [ -e "${ marker }" ] && grep -Eq '${ pattern }' && exit 1\n`
    + 'exit 0\n', { mode: 0o755 });
  writeFileSync(marker, '');
  runGit(['config', 'core.hooksPath', hooks], root);

  return marker;
}

export function undo(handover: Handover, time: string): UndoOutcome {
  return undoRun({
    dataDir: handover.run.dataDir,
    sessionId: ASKING_SESSION,
    projectRoot: handover.run.projectRoot,
    runDirectory: handover.run.state.runDirectory,
    time,
  });
}

export function readSnapshot(handover: Handover): Snapshot {
  const root = handover.run.projectRoot;

  return {
    refs: read(root, [
      'for-each-ref',
      '--format=%(refname) %(objectname)',
      'refs/heads',
      'refs/tags',
    ]),
    branch: read(root, ['symbolic-ref', 'HEAD']),
    index: read(root, ['write-tree']),
    stamp: getTreeStamp(root),
    ignored: readFileSync(handover.ignored, 'utf8'),
    outside: readFileSync(handover.outside, 'utf8'),
  };
}

export function readBackupRows(runDirectory: string): readonly Backup[] {
  return readRunRows(runDirectory).flatMap(({ kind, fields: { original, copy } }) =>
    kind === 'backup' && typeof original === 'string' && typeof copy === 'string'
      ? [{ original, copy }]
      : []);
}

export function read(root: string, args: readonly string[]): string {
  return runGit(args, root).trim();
}
