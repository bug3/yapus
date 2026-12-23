import {
  closeSync,
  existsSync,
  lstatSync,
  openSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
} from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { readRunRows } from '../../../shared/afk/record/read-run-rows.ts';
import { getRestorePointRef } from '../restore-point/get-restore-point-ref.ts';
import {
  recordRestorePoint,
  type RestorePoint,
} from '../../../../shared/afk/restore/record-restore-point.ts';
import {
  getRunId,
  getRunsDirectory,
  RUN_FILES,
} from '../../../../shared/afk/get-run-directory.ts';
import { getActiveRefusal } from './get-active-refusal.ts';
import { getIgnoredBlock } from './get-ignored-block.ts';
import {
  type Backup,
  getBackupsToRestore,
  MISSING_OBJECT,
  type Skipped,
  UNDO_DIRECTORY_PREFIX,
} from './get-backups-to-restore.ts';
import { getGit, type Git } from '../../../../shared/afk/restore/get-git.ts';
import {
  deleteRefs, moveRefs, readRefsUnder, type RefMove,
} from '../../../../shared/afk/restore/move-refs.ts';
import { parseRunDirectory } from './parse-run-directory.ts';
import {
  END_POINT_FILE,
  type EndPoint,
  NEXT_POINT_FILE,
  readEndPoint,
  writeEndPoint,
} from './read-end-point.ts';
import {
  getPointRefusal, readRestorePoint,
} from '../../../../shared/afk/restore/read-restore-point.ts';
import {
  getOriginalRefusal,
  type Restored,
  restoreBackups,
  saveOriginals,
} from './restore-backups.ts';
import {
  type Detached, restoreRepository, type RestoreTarget,
} from '../../../../shared/afk/restore/restore-repository.ts';

// The state an undo under way replaces, kept under this ref name until it
// replaces the end point.
const NEXT = 'next';
const END = 'end';
// The end point an undo replaces, kept under this ref name while it moves
// next to end.
const PREVIOUS_END = 'previous-end';
// The state an undo finds when it finishes one that stopped midway, kept
// under <restore point ref>/resume_<time> and in refs_resume_<time>.json.
const RESUME_PREFIX = 'resume_';
const REFS_FILE_PREFIX = 'refs_';
// One undo at a time in a repository, in its git common dir.
const UNDO_LOCK = 'yapus-afk-undo.lock';
const EXISTS = 'EEXIST';
const NUL = '\0';
// The files git keeps while an operation waits for the person, each under the
// git directory of the work tree, with the operation's name and the command
// that ends it, as the start refuses the same states; an am session keeps
// rebase-apply too, so it comes first.
const OPERATIONS = [
  { file: 'MERGE_HEAD', name: 'a merge', command: 'git merge --abort' },
  { file: 'rebase-merge', name: 'a rebase', command: 'git rebase --abort' },
  { file: 'rebase-apply/applying', name: 'an am session', command: 'git am --abort' },
  { file: 'rebase-apply', name: 'a rebase', command: 'git rebase --abort' },
  { file: 'CHERRY_PICK_HEAD', name: 'a cherry-pick', command: 'git cherry-pick --abort' },
  { file: 'REVERT_HEAD', name: 'a revert', command: 'git revert --abort' },
  { file: 'BISECT_LOG', name: 'a bisect', command: 'git bisect reset' },
] as const;

export interface UndoRequest {
  readonly dataDir: string;
  // The session that asks for the undo.
  readonly sessionId: string;
  // The run's work root, the work tree the undo restores, which may differ
  // from the state root the run directory lies under.
  readonly projectRoot: string;
  readonly runDirectory: string;
  // The ISO time of the undo, which names its directory under backups/.
  readonly time: string;
}

export type UndoOutcome =
  | { readonly kind: 'refused'; readonly reason: string }
  | {
    readonly kind: 'undone';
    // The state the repository is back in: the handover, on the first undo,
    // or the state the last undo replaced.
    readonly to: 'handover' | 'end';
    // The ref the replaced state is kept under.
    readonly end: string;
    // The files put back from their copies or removed again.
    readonly restored: readonly string[];
    // The files not put back, each with why.
    readonly skipped: readonly Skipped[];
    // The ref the state found when finishing a stopped undo is kept under.
    readonly resumed: string | undefined;
    // The other work trees detached at their commit, each from a branch this
    // undo moved or deleted.
    readonly detached: readonly Detached[];
  };

// A point a file of the run directory holds, with the ref git keeps it under.
interface KeptPoint {
  readonly file: string;
  readonly point: RestorePoint;
  readonly kept: string;
}

interface Undo {
  readonly git: Git;
  readonly request: UndoRequest;
  readonly nextPath: string;
  readonly backups: readonly Backup[];
}

// What an undo brought back beside the repository: the backups, and the
// other work trees it detached.
interface Finished {
  readonly files: Restored;
  readonly detached: readonly Detached[];
}

// Undoes the run in the run directory. The first undo brings the repository
// back to the restore point of refs.json and puts back the guard's copies;
// each later one brings back the state the undo before it replaced, with the
// contents it overwrote. An undo first records the state it replaces under
// <restore point ref>/next and in refs_next.json, copying each file it will
// put back into backups/undo_<time>/ with a backup row; once done, that
// state becomes the end point, under <restore point ref>/end and in
// refs_end.json. An undo that stopped midway is finished by the next one,
// which first records the state it finds, as the stopped one left it or as
// changed since, under <restore point ref>/resume_<time> and in
// refs_resume_<time>.json. An undo is refused for a run directory no entry
// of the machine's run index names, while a run of the repository is active,
// while a merge, rebase, am session, cherry-pick, revert or bisect is in
// progress in it, while another undo of it holds the lock, and when a point a
// file of the run directory holds differs from the refs git keeps for it. A
// file whose copy, recorded path or parent directory fails a check is not put
// back and is named in skipped with why; the rest goes on. Every check that
// needs no change runs before the first change. Another work tree on a branch
// the undo moves or deletes is detached at its commit and named in detached;
// the undo that brings the branch back leaves it detached, at the branch's
// tip.
export function undoRun(request: UndoRequest): UndoOutcome {
  const { projectRoot, runDirectory } = request;
  const name = parseRunDirectory(runDirectory);

  if (name === undefined) {
    throw new Error(`${ runDirectory } is not a run directory <YYYY-MM>/<id>/<DD>T<HH-MM-SS>Z`);
  }

  const reason = getActiveRefusal(request.dataDir, {
    sessionId: request.sessionId,
    projectRoot,
    runDirectory,
    runSessionId: name.sessionId,
    runId: name.runId,
    time: request.time,
  });

  if (reason !== undefined) {
    return { kind: 'refused', reason };
  }

  const git = getGit(projectRoot);
  const operation = getOperationRefusal(git);

  if (operation !== undefined) {
    return { kind: 'refused', reason: operation };
  }

  const lock = resolve(projectRoot, git.run(['rev-parse', '--git-common-dir']), UNDO_LOCK);

  try {
    closeSync(openSync(lock, 'wx'));
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === EXISTS) {
      return {
        kind: 'refused',
        reason: `another undo of this repository holds ${ lock }; when none runs, remove it`,
      };
    }

    throw error;
  }

  try {
    return undoLocked(git, request, getRestorePointRef(name.runId));
  } finally {
    rmSync(lock, { force: true });
  }
}

function undoLocked(git: Git, request: UndoRequest, ref: string): UndoOutcome {
  const { projectRoot, runDirectory, time } = request;
  const endPath = join(runDirectory, END_POINT_FILE);
  const end = readEndPoint(endPath);
  const target = end?.point ?? readRestorePoint(join(runDirectory, RUN_FILES.refs));
  const next = `${ ref }/${ NEXT }`;
  const endRef = `${ ref }/${ END }`;
  const nextPath = join(runDirectory, NEXT_POINT_FILE);
  const stopped = readEndPoint(nextPath);
  const previousEnd = `${ ref }/${ PREVIOUS_END }`;
  const hasNext = readRefsUnder(git, next).size > 0;
  // An undo that stopped while it moved next to end left the end point's refs
  // under previous-end. One that stopped after the move has only the rename
  // left, and end then holds the stopped one's point, not the target's.
  const endKept = readRefsUnder(git, endRef).size > 0 ? endRef : previousEnd;
  const isRenameLeft = stopped !== undefined && !hasNext;
  const targetKept: readonly KeptPoint[] = isRenameLeft
    ? []
    : [end === undefined
      ? { file: RUN_FILES.refs, point: target, kept: ref }
      : { file: END_POINT_FILE, point: target, kept: endKept }];
  const stoppedKept: readonly KeptPoint[] = stopped === undefined
    ? []
    : [{ file: NEXT_POINT_FILE, point: stopped.point, kept: hasNext ? next : endRef }];
  const refusal = getFileRefusal(git, [...targetKept, ...stoppedKept]);

  if (refusal !== undefined) {
    return { kind: 'refused', reason: refusal };
  }

  // The target is left unread: no ref keeps it after the move.
  if (isRenameLeft) {
    renameSync(nextPath, endPath);

    return {
      kind: 'undone',
      to: end === undefined ? 'handover' : 'end',
      end: endRef,
      restored: [],
      skipped: [],
      resumed: undefined,
      detached: [],
    };
  }

  const selected = getBackupsToRestore(git, {
    projectRoot,
    runDirectory,
    rows: readRunRows(runDirectory),
    from: end,
    commit: target.workingTree,
  });
  const checked = selected.backups.map((backup) => ({
    backup,
    reason: getOriginalRefusal(backup.original),
  }));
  const undo = {
    git,
    request,
    nextPath,
    backups: checked.flatMap(({ backup, reason }) => reason === undefined ? [backup] : []),
  };
  const resumeName = `${ RESUME_PREFIX }${ getRunId(time) }`;
  const resumed = stopped === undefined ? undefined : `${ ref }/${ resumeName }`;

  checkObjects(git, target);

  const block = getIgnoredBlock(git, target.workingTree);

  if (block !== undefined) {
    return { kind: 'refused', reason: block };
  }

  if (stopped === undefined) {
    // Under the lock, refs under next with no refs_next.json are those of an
    // undo that stopped before it changed anything.
    deleteRefs(git, next);
    recordReplaced(undo, target, { ref: next, path: nextPath });
  } else if (resumed !== undefined) {
    const path = join(runDirectory, `${ REFS_FILE_PREFIX }${ resumeName }.json`);

    recordReplaced(undo, target, { ref: resumed, path });
  }

  const state = { ...target, lost: selected.lost, restored: end?.restored };
  const { files, detached } = finishUndo(undo, state, {
    from: next,
    to: endRef,
    aside: previousEnd,
  });

  renameSync(nextPath, endPath);

  return {
    kind: 'undone',
    to: end === undefined ? 'handover' : 'end',
    end: endRef,
    restored: files.restored,
    skipped: [
      ...selected.skipped,
      ...checked.flatMap(({ backup, reason }) =>
        reason === undefined ? [] : [{ original: backup.original, reason }]),
      ...files.skipped,
    ],
    resumed,
    detached,
  };
}

// Brings back the target and the backups, then moves next to end.
function finishUndo(undo: Undo, target: RestoreTarget, move: RefMove): Finished {
  const detached = restoreRepository(
    undo.git,
    target,
    getRunsDirectory(undo.request.runDirectory),
  );
  const files = restoreBackups(undo.backups);

  moveRefs(undo.git, move);

  return { files, detached };
}

// Why the undo cannot bring the repository back while git waits for the
// person to end an operation, whose files the undo would leave and whose
// conflicts git cannot record; undefined when none is in progress.
function getOperationRefusal(git: Git): string | undefined {
  const paths = git.run(['rev-parse', ...OPERATIONS.flatMap(({ file }) => ['--git-path', file])])
    .split('\n');
  const operation = OPERATIONS
    .map((entry, index) => ({ ...entry, path: paths[index] ?? '' }))
    .find(({ path }) => path !== '' && existsSync(resolve(git.cwd, path)));

  return operation === undefined
    ? undefined
    : `/afk undo does not run while ${ operation.name } is in progress; `
      + `end it with ${ operation.command }, then type /afk undo again`;
}

// Why the undo may not use a point a file of the run directory holds, which
// someone could have planted: the first refusal of getPointRefusal, with the
// file it names; undefined when every point matches the refs git keeps.
function getFileRefusal(git: Git, points: readonly KeptPoint[]): string | undefined {
  for (const { file, point, kept } of points) {
    const reason = getPointRefusal(git, point, kept);

    if (reason !== undefined) {
      return `${ file } of the run does not match the restore point git keeps: ${ reason }; `
        + 'the undo changed nothing';
    }
  }

  return undefined;
}

// Records the state the undo is about to replace under the ref and in the
// file at path, with a copy of each file it will put back, and of each file
// the restore of target will write over that git ignores by now and the
// recorded state therefore lacks, in a directory backups/undo_<time>/ of its
// own.
function recordReplaced(
  undo: Undo,
  target: RestorePoint,
  { ref, path }: { readonly ref: string; readonly path: string },
): void {
  const { projectRoot, runDirectory, time } = undo.request;
  const backups = `${ UNDO_DIRECTORY_PREFIX }${ getRunId(time) }`;
  const undoDirectory = join(runDirectory, RUN_FILES.backups, backups);

  if (existsSync(undoDirectory)) {
    throw new Error(`${ undoDirectory } exists: an undo of this run ran in this second; `
      + 'run it again');
  }

  const point = recordRestorePoint(projectRoot, ref);
  const originals = new Set(undo.backups.map(({ original }) => original));
  const ignored = getUnrecordedFiles(undo.git, point.workingTree, target.workingTree)
    .filter((original) => !originals.has(original))
    .map((original): Backup => ({ original, copy: undefined }));
  const absent = saveOriginals([...undo.backups, ...ignored],
    { runDirectory, undoDirectory, time });
  const replaced: EndPoint = { point, backups, absent, restored: target.workingTree };

  writeEndPoint(path, replaced);
}

// The files, by their real path, that stand in the work tree and that target
// holds and recorded lacks: git took them for the point recorded only when it
// does not ignore them. One below a link or a file is left out, since the
// restore writes nothing through it, and so is one that stands under a name of
// another letter case, which a volume that ignores case finds too: recorded
// holds that file by its own name.
function getUnrecordedFiles(git: Git, recorded: string, target: string): readonly string[] {
  const top = realpathSync(resolve(git.cwd, git.run(['rev-parse', '--show-cdup'])));

  const standing = git.read([
    'diff-tree', '-r', '--no-relative', '--no-renames', '--name-only', '--diff-filter=A', '-z',
    recorded, target,
  ]).stdout.split(NUL)
    .filter((path) => path !== '' && getOriginalRefusal(join(top, path)) === undefined
      && lstatSync(join(top, path), { throwIfNoEntry: false }) !== undefined);
  const names = new Map([...new Set(standing.map((path) => dirname(path)))]
    .map((directory) => [directory, readNames(top, directory)] as const));

  return standing
    .filter((path) => names.get(dirname(path))?.has(basename(path).normalize()) === true)
    .map((path) => join(top, path));
}

// The names in the directory, given relative to top, or none when it stands
// under another letter case itself. In one Unicode form, since a volume may
// keep another than git.
function readNames(top: string, directory: string): ReadonlySet<string> {
  const real = realpathSync.native(join(top, directory));
  const isNamedSo = real.normalize()
    === join(realpathSync.native(top), directory).normalize();

  return new Set(isNamedSo ? readdirSync(real).map((name) => name.normalize()) : []);
}

// Throws naming the objects of the point git no longer has.
function checkObjects(git: Git, point: RestorePoint): void {
  const objects = [point.index, point.workingTree, ...Object.values(point.refs)];
  const missing = git.run(['cat-file', '--batch-check'], {
    input: objects.map((object) => `${ object }\n`).join(''),
  }).split('\n').filter((line) => line.endsWith(MISSING_OBJECT));

  if (missing.length > 0) {
    throw new Error(`the restore point's objects are gone: ${ missing.join(', ') }`);
  }
}
