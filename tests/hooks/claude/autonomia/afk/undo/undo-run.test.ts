import assert from 'node:assert/strict';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import {
  getRestorePointRef,
} from '../../../../../../hooks/claude/autonomia/afk/restore-point/get-restore-point-ref.ts';
import {
  writeRestorePoint,
} from '../../../../../../hooks/shared/afk/restore/write-restore-point.ts';
import {
  addRunToIndex,
} from '../../../../../../hooks/claude/shared/afk/run-index/read-run-index.ts';
import {
  readEndPoint,
  writeEndPoint,
} from '../../../../../../hooks/claude/autonomia/afk/undo/read-end-point.ts';
import {
  readRestorePoint,
} from '../../../../../../hooks/shared/afk/restore/read-restore-point.ts';
import { undoRun } from '../../../../../../hooks/claude/autonomia/afk/undo/undo-run.ts';
import { runGit } from '../../../../../helpers/run-git.ts';
import { SESSION_ID } from '../../../shared/afk/helpers/make-afk-run.ts';
import { getRunName } from '../../../../../../hooks/shared/afk/get-run-directory.ts';
import {
  ASKING_SESSION, backUp, FIRST_UNDO, FIRST_UNDO_DIRECTORY, makeHandover, NOT_RECORDED, read,
  readBackupRows, readSnapshot, SECOND_UNDO, stopUndo, THIRD_UNDO, undo, workAsTheRun,
} from './undo-run/make-handover.ts';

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
        skipped: [],
        resumed: undefined,
        detached: [],
      },
      before,
    ],
  );
});

test('keeps every copy when the directory of runs links inside the project', (t) => {
  const handover = makeHandover(t);
  const { dataDir, state } = handover.run;
  const root = handover.run.projectRoot;
  const afk = join(root, '.yapus', 'afk');
  const store = join(root, 'store');

  rmSync(join(afk, '.gitignore'));
  mkdirSync(store);
  renameSync(afk, join(store, 'afk'));
  symlinkSync(join(store, 'afk'), afk);
  addRunToIndex(dataDir, { runDirectory: state.runDirectory, runId: state.runId });
  workAsTheRun(handover);

  const outcome = undo(handover, FIRST_UNDO);

  assert.deepEqual(
    [
      outcome.kind === 'undone' ? outcome.restored : outcome.reason,
      readBackupRows(state.runDirectory).filter(({ copy }) => !existsSync(copy)),
      readFileSync(handover.ignored, 'utf8'),
      readFileSync(handover.outside, 'utf8'),
      readFileSync(join(root, 'draft.md'), 'utf8'),
    ],
    [
      [handover.ignored, handover.outside],
      [],
      'handover log\n',
      'outside handover\n',
      'draft\n',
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
  undo(handover, THIRD_UNDO);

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
        reason: `the run ${ getRunName(handover.run.state.runDirectory) } of this repository is `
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

test('skips a backup whose copy is gone, names it, and undoes the rest', (t) => {
  const handover = makeHandover(t);
  const before = readSnapshot(handover);

  workAsTheRun(handover);

  // The first copy of the outside file, the one the undo puts back.
  rmSync(join(handover.run.state.runDirectory, 'backups', '2'), { recursive: true });

  const outcome = undo(handover, FIRST_UNDO);

  assert.deepEqual(
    [outcome.kind === 'undone' ? outcome.skipped : outcome.reason, readSnapshot(handover)],
    [
      [{ original: handover.outside, reason: 'its copy is gone' }],
      { ...before, outside: 'outside run again\n' },
    ],
  );
});

test('refuses a planted run directory no run state names and changes nothing', (t) => {
  const handover = makeHandover(t);

  workAsTheRun(handover);

  const during = readSnapshot(handover);
  const { runDirectory } = handover.run.state;
  const planted = join(dirname(dirname(runDirectory)), 'planted', '30T11-23-04Z');

  cpSync(runDirectory, planted, { recursive: true });

  const outcome = undoRun({
    dataDir: handover.run.dataDir,
    sessionId: ASKING_SESSION,
    projectRoot: handover.run.projectRoot,
    runDirectory: planted,
    time: FIRST_UNDO,
  });

  assert.deepEqual([outcome, readSnapshot(handover)], [
    {
      kind: 'refused',
      reason: 'no run state of this machine names the run planted/30T11-23-04Z; '
        + 'only a run started here can be undone',
    },
    during,
  ]);
});

test('refuses a refs.json whose ref name holds a line break and changes nothing', (t) => {
  const handover = makeHandover(t);
  const path = join(handover.run.state.runDirectory, 'refs.json');
  const name = 'refs/heads/x\ndelete refs/heads/main';
  const { runDirectory } = handover.run.state;

  writeRestorePoint(runDirectory, {
    ...readRestorePoint(path),
    refs: Object.fromEntries([[name, 'a'.repeat(40)]]),
  });
  workAsTheRun(handover);

  const during = readSnapshot(handover);

  assert.deepEqual([undo(handover, FIRST_UNDO), readSnapshot(handover)], [
    {
      kind: 'refused',
      reason: 'refs.json of the run does not match the restore point git keeps: '
        + `it names ${ JSON.stringify(name) }, not a branch, a tag or an object id; `
        + 'the undo changed nothing',
    },
    during,
  ]);
});

test('takes no absent entry of refs_end.json that no backup row names', (t) => {
  const handover = makeHandover(t);
  const victim = join(dirname(handover.outside), 'victim.txt');
  const path = join(handover.run.state.runDirectory, 'refs_end.json');

  writeFileSync(victim, 'keep me\n');
  workAsTheRun(handover);
  undo(handover, FIRST_UNDO);

  const end = readEndPoint(path);

  assert.ok(end !== undefined);
  writeEndPoint(path, { ...end, absent: [victim] });

  const outcome = undo(handover, SECOND_UNDO);

  assert.deepEqual(
    [outcome.kind === 'undone' ? outcome.skipped : outcome.reason, readFileSync(victim, 'utf8')],
    [
      [{ original: victim, reason: NOT_RECORDED }],
      'keep me\n',
    ],
  );
});
