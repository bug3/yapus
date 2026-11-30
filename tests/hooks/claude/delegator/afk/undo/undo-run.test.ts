import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { type TestContext, test } from 'node:test';
import {
  appendRunRow,
} from '../../../../../../hooks/claude/delegator/afk/record/append-run-row.ts';
import {
  readRunRows,
} from '../../../../../../hooks/claude/delegator/afk/record/read-run-rows.ts';
import {
  getRestorePointRef,
} from '../../../../../../hooks/claude/delegator/afk/restore-point/get-restore-point-ref.ts';
import {
  recordRestorePoint,
} from '../../../../../../hooks/claude/delegator/afk/restore-point/record-restore-point.ts';
import {
  writeRestorePoint,
} from '../../../../../../hooks/claude/delegator/afk/restore-point/write-restore-point.ts';
import {
  getTreeStamp,
} from '../../../../../../hooks/claude/delegator/afk/state/get-tree-stamp.ts';
import {
  undoRun,
  type UndoOutcome,
} from '../../../../../../hooks/claude/delegator/afk/undo/undo-run.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';
import { runGit } from '../../../../../helpers/run-git.ts';
import { type AfkRun, makeAfkRun, SESSION_ID } from '../helpers/make-afk-run.ts';

const FIRST_UNDO = '2026-11-30T22:00:00.000Z';
const SECOND_UNDO = '2026-11-30T22:00:01.000Z';
const FIRST_UNDO_DIRECTORY = 'undo_2026-11-30T22-00-00Z';
const ROW_TIME = '2026-11-30T21:00:00.000Z';
const ASKING_SESSION = 'asking-session';
const FILES = [
  { path: '.gitignore', text: '*.log\n' },
  { path: 'tracked.md', text: 'handover\n' },
  { path: 'kept.md', text: 'handover\n' },
];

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

test('brings back the refs, the branch, the index, the tree and the backed-up files', (t) => {
  const handover = makeHandover(t);
  const before = readSnapshot(handover);

  workAsTheRun(handover);

  const outcome = undo(handover, FIRST_UNDO);

  assert.deepEqual(
    [outcome, readSnapshot(handover)],
    [
      {
        kind: 'undone',
        to: 'handover',
        end: `${ getRestorePointRef(handover.run.state.runId) }/end`,
        restored: [handover.ignored, handover.outside],
        resumed: undefined,
      },
      before,
    ],
  );
});

test('leaves the run directory and the untracked file the run deleted, from the tree', (t) => {
  const handover = makeHandover(t);
  const { runDirectory } = handover.run.state;

  workAsTheRun(handover);
  undo(handover, FIRST_UNDO);

  assert.deepEqual(
    [
      existsSync(join(runDirectory, 'refs.json')),
      existsSync(join(runDirectory, 'record.jsonl')),
      readFileSync(join(handover.run.projectRoot, 'draft.md'), 'utf8'),
      existsSync(join(handover.run.projectRoot, 'new.md')),
    ],
    [true, true, 'draft\n', false],
  );
});

test('keeps the end state under end/ and the overwritten contents under undo_<time>', (t) => {
  const handover = makeHandover(t);
  const { runDirectory, runId } = handover.run.state;

  workAsTheRun(handover);

  const end = readSnapshot(handover);
  const work = read(handover.run.projectRoot, ['rev-parse', 'feat/afk-work']);

  undo(handover, FIRST_UNDO);

  const ref = getRestorePointRef(runId);
  const copies = join(runDirectory, 'backups', FIRST_UNDO_DIRECTORY);

  assert.deepEqual(
    [
      read(handover.run.projectRoot, ['rev-parse', `${ ref }/end/heads/feat/afk-work`]),
      read(handover.run.projectRoot, ['rev-parse', `${ ref }/end/working-tree^{tree}`]),
      read(handover.run.projectRoot, ['for-each-ref', `${ ref }/next/`]),
      readFileSync(join(copies, handover.ignored), 'utf8'),
      readFileSync(join(copies, handover.outside), 'utf8'),
      readBackupRows(runDirectory).slice(-2),
    ],
    [
      work,
      end.stamp,
      '',
      end.ignored,
      end.outside,
      [
        { original: handover.ignored, copy: join(copies, handover.ignored) },
        { original: handover.outside, copy: join(copies, handover.outside) },
      ],
    ],
  );
});

test('brings back the run\'s state on a second undo, the overwritten contents included', (t) => {
  const handover = makeHandover(t);

  workAsTheRun(handover);

  const end = readSnapshot(handover);

  undo(handover, FIRST_UNDO);

  const outcome = undo(handover, SECOND_UNDO);

  assert.deepEqual(
    [outcome.kind === 'undone' ? outcome.to : outcome.reason, readSnapshot(handover)],
    ['end', end],
  );
});

test('brings back the handover again on a third undo', (t) => {
  const handover = makeHandover(t);
  const before = readSnapshot(handover);

  workAsTheRun(handover);
  undo(handover, FIRST_UNDO);
  undo(handover, SECOND_UNDO);
  undo(handover, '2026-11-30T22:00:02.000Z');

  assert.deepEqual(readSnapshot(handover), before);
});

test('removes again on the second undo a backed-up file the run deleted', (t) => {
  const handover = makeHandover(t);
  const deleted = join(dirname(handover.outside), 'deleted.txt');

  writeFileSync(deleted, 'deleted\n');
  workAsTheRun(handover);
  backUp(handover, deleted);
  rmSync(deleted);
  undo(handover, FIRST_UNDO);

  const afterFirst = readFileSync(deleted, 'utf8');

  undo(handover, SECOND_UNDO);

  assert.deepEqual([afterFirst, existsSync(deleted)], ['deleted\n', false]);
});

test('finishes an undo that stopped before it moved its refs', (t) => {
  const handover = makeHandover(t);
  const before = readSnapshot(handover);
  const { projectRoot, runDirectory, runId } = handover.run.state;
  const ref = getRestorePointRef(runId);

  stopUndo(t, handover);

  const stopped = [
    read(projectRoot, ['for-each-ref', '--format=%(refname)', `${ ref }/next/index`]),
    existsSync(join(runDirectory, 'refs_next.json')),
  ];
  const outcome = undo(handover, SECOND_UNDO);

  assert.deepEqual(
    [
      stopped,
      outcome.kind === 'undone' ? outcome.resumed : outcome.reason,
      readSnapshot(handover),
      read(projectRoot, ['for-each-ref', '--format=%(refname)', `${ ref }/next/`]),
      existsSync(join(runDirectory, 'refs_next.json')),
      readFileSync(join(runDirectory, 'backups', FIRST_UNDO_DIRECTORY, handover.outside), 'utf8'),
    ],
    [
      [`${ ref }/next/index`, true],
      `${ ref }/resume_2026-11-30T22-00-01Z`,
      before,
      '',
      false,
      'outside run again\n',
    ],
  );
});

test('keeps the work made after an undo stopped when it finishes that undo', (t) => {
  const handover = makeHandover(t);
  const { projectRoot, runDirectory, runId } = handover.run.state;
  const resumed = `${ getRestorePointRef(runId) }/resume_2026-11-30T22-00-01Z`;
  const copies = join(runDirectory, 'backups', 'undo_2026-11-30T22-00-01Z');

  stopUndo(t, handover);
  runGit(['checkout', '--quiet', '-b', 'feat/after-stop'], projectRoot);
  runGit(['commit', '--quiet', '--allow-empty', '--message', 'after'], projectRoot);
  writeFileSync(handover.outside, 'outside after stop\n');

  const after = read(projectRoot, ['rev-parse', 'HEAD']);

  undo(handover, SECOND_UNDO);

  assert.deepEqual(
    [
      read(projectRoot, ['rev-parse', `${ resumed }/heads/feat/after-stop`]),
      readFileSync(join(copies, handover.outside), 'utf8'),
      existsSync(join(runDirectory, 'refs_resume_2026-11-30T22-00-01Z.json')),
    ],
    [after, 'outside after stop\n', true],
  );
});

test('refuses an undo while another holds the lock of the repository', (t) => {
  const handover = makeHandover(t);
  const lock = join(handover.run.projectRoot, '.git', 'yapus-afk-undo.lock');

  writeFileSync(lock, '');

  assert.deepEqual(undo(handover, FIRST_UNDO), {
    kind: 'refused',
    reason: `another undo of this repository holds ${ lock }; when none runs, remove it`,
  });
});

test('drops the refs of an undo that stopped before it changed anything', (t) => {
  const handover = makeHandover(t);
  const before = readSnapshot(handover);
  const { projectRoot, runId } = handover.run.state;
  const ref = getRestorePointRef(runId);

  workAsTheRun(handover);
  runGit(['update-ref', `${ ref }/next/index`, 'HEAD'], projectRoot);
  undo(handover, FIRST_UNDO);

  assert.deepEqual(
    [readSnapshot(handover), read(projectRoot, ['for-each-ref', `${ ref }/next/`])],
    [before, ''],
  );
});

test('refuses a run active in another session and changes nothing', (t) => {
  const handover = makeHandover(t, false);

  workAsTheRun(handover);

  const during = readSnapshot(handover);
  const outcome = undo(handover, FIRST_UNDO);

  assert.deepEqual(
    [
      outcome,
      readSnapshot(handover),
      read(handover.run.projectRoot, [
        'for-each-ref',
        `${ getRestorePointRef(handover.run.state.runId) }/end/`,
        `${ getRestorePointRef(handover.run.state.runId) }/next/`,
      ]),
    ],
    [
      {
        kind: 'refused',
        reason: `the run ${ basename(handover.run.state.runDirectory) } of this repository is `
          + `active in session ${ SESSION_ID }; end it there with /afk off before undoing a run`,
      },
      during,
      '',
    ],
  );
});

test('throws for a path that is not a run directory', (t) => {
  const handover = makeHandover(t);

  assert.throws(
    () => undoRun({
      dataDir: handover.run.dataDir,
      sessionId: ASKING_SESSION,
      projectRoot: handover.run.projectRoot,
      runDirectory: handover.run.projectRoot,
      time: FIRST_UNDO,
    }),
    /is not a run directory/u,
  );
});

test('throws before any change when a backup\'s copy is gone', (t) => {
  const handover = makeHandover(t);

  workAsTheRun(handover);

  const during = readSnapshot(handover);

  // The first copy of the outside file, the one the undo puts back.
  rmSync(join(handover.run.state.runDirectory, 'backups', '2'), { recursive: true });

  assert.throws(() => undo(handover, FIRST_UNDO), /is gone/u);
  assert.deepEqual(readSnapshot(handover), during);
});

// A repository at the handover of an ended run of SESSION_ID, or an active
// one: a staged change, an untracked file, an ignored file, a tag, a file
// outside the project, and the restore point recorded with its refs.json.
function makeHandover(t: TestContext, isEnded = true): Handover {
  const endedAt = new Date().toISOString();
  const run = makeAfkRun(t, {
    files: FILES,
    state: isEnded ? { endedAt, endReason: 'off' } : {},
  });
  const root = run.projectRoot;
  const ignored = join(root, 'cache.log');
  const outside = join(makeTempDir(t), 'outside.txt');

  runGit(['tag', 'v1'], root);
  writeFileSync(join(root, 'tracked.md'), 'staged\n');
  runGit(['add', 'tracked.md'], root);
  writeFileSync(join(root, 'notes.md'), 'notes\n');
  writeFileSync(join(root, 'draft.md'), 'draft\n');
  writeFileSync(ignored, 'handover log\n');
  writeFileSync(outside, 'outside handover\n');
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
function workAsTheRun(handover: Handover): void {
  const root = handover.run.projectRoot;

  runGit(['checkout', '--quiet', '-b', 'feat/afk-work'], root);
  runGit(['add', '--all'], root);
  runGit(['commit', '--quiet', '--message', 'work'], root);
  runGit(['rm', '--quiet', 'kept.md'], root);
  runGit(['commit', '--quiet', '--message', 'delete'], root);
  runGit(['tag', 'v2'], root);
  writeFileSync(join(root, 'new.md'), 'new\n');
  backUp(handover, join(root, 'draft.md'));
  rmSync(join(root, 'draft.md'));
  backUp(handover, handover.ignored);
  writeFileSync(handover.ignored, 'run log\n');
  backUp(handover, handover.outside);
  writeFileSync(handover.outside, 'outside run\n');
  backUp(handover, handover.outside);
  writeFileSync(handover.outside, 'outside run again\n');
}

// Copies the file into backups/ under its absolute path, numbered by its
// row, with a backup row, as the guard does before a change.
function backUp(handover: Handover, original: string): void {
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
function stopUndo(t: TestContext, handover: Handover): void {
  const hooks = makeTempDir(t);
  const marker = join(hooks, 'refuse');

  writeFileSync(join(hooks, 'reference-transaction'), '#!/bin/sh\n'
    + `[ "$1" = prepared ] && [ -e "${ marker }" ] && grep -q '/end/' && exit 1\nexit 0\n`, {
    mode: 0o755,
  });
  writeFileSync(marker, '');
  runGit(['config', 'core.hooksPath', hooks], handover.run.projectRoot);
  workAsTheRun(handover);
  assert.throws(() => undo(handover, FIRST_UNDO), /update-ref/u);
  rmSync(marker);
}

function undo(handover: Handover, time: string): UndoOutcome {
  return undoRun({
    dataDir: handover.run.dataDir,
    sessionId: ASKING_SESSION,
    projectRoot: handover.run.projectRoot,
    runDirectory: handover.run.state.runDirectory,
    time,
  });
}

function readSnapshot(handover: Handover): Snapshot {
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

function readBackupRows(runDirectory: string): readonly Backup[] {
  return readRunRows(runDirectory).flatMap(({ kind, fields: { original, copy } }) =>
    kind === 'backup' && typeof original === 'string' && typeof copy === 'string'
      ? [{ original, copy }]
      : []);
}

function read(root: string, args: readonly string[]): string {
  return runGit(args, root).trim();
}
