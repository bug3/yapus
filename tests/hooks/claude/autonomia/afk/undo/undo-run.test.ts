import assert from 'node:assert/strict';
import {
  appendFileSync,
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { type TestContext, test } from 'node:test';
import {
  appendRunRow,
} from '../../../../../../hooks/claude/autonomia/afk/record/append-run-row.ts';
import {
  readRunRows,
} from '../../../../../../hooks/claude/shared/afk/record/read-run-rows.ts';
import {
  getRestorePointRef,
} from '../../../../../../hooks/claude/autonomia/afk/restore-point/get-restore-point-ref.ts';
import {
  recordRestorePoint,
} from '../../../../../../hooks/shared/afk/restore/record-restore-point.ts';
import {
  writeRestorePoint,
} from '../../../../../../hooks/shared/afk/restore/write-restore-point.ts';
import {
  addRunToIndex,
} from '../../../../../../hooks/claude/shared/afk/run-index/read-run-index.ts';
import {
  getTreeStamp,
} from '../../../../../../hooks/shared/afk/restore/get-tree-stamp.ts';
import {
  readEndPoint,
  writeEndPoint,
} from '../../../../../../hooks/claude/autonomia/afk/undo/read-end-point.ts';
import {
  readRestorePoint,
} from '../../../../../../hooks/shared/afk/restore/read-restore-point.ts';
import {
  undoRun,
  type UndoOutcome,
} from '../../../../../../hooks/claude/autonomia/afk/undo/undo-run.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';
import { runGit } from '../../../../../helpers/run-git.ts';
import { type AfkRun, makeAfkRun, SESSION_ID } from '../../../shared/afk/helpers/make-afk-run.ts';
import { getRunName } from '../../../../../../hooks/shared/afk/get-run-directory.ts';

const FIRST_UNDO = '2026-11-30T22:00:00.000Z';
const SECOND_UNDO = '2026-11-30T22:00:01.000Z';
const THIRD_UNDO = '2026-11-30T22:00:02.000Z';
const FIRST_UNDO_DIRECTORY = 'undo_2026-11-30T22-00-00Z';
const ROW_TIME = '2026-11-30T21:00:00.000Z';
// An object id git does not have.
const PRUNED = 'f'.repeat(40);
const ASKING_SESSION = 'asking-session';
const NOT_RECORDED = 'it is to be removed, and no backup row of this run names it';
// The identity of a commit in a nested repository, which the runner of the CI
// cannot derive from its account and the isolated git config does not give.
const NESTED_IDENTITY = ['-c', 'user.name=yapus test', '-c', 'user.email=test@example.invalid'];
const FILES = [
  { path: '.gitignore', text: '*.log\n' },
  { path: 'tracked.md', text: 'handover\n' },
  { path: 'kept.md', text: 'handover\n' },
];

// Runs a test only where a file answers to its name in another letter case, as
// on the volumes of macOS by default.
const CASELESS = { skip: !existsSync(import.meta.filename.toUpperCase()) };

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

test('gives a file the run renamed in letter case alone its name of each state', (t) => {
  const handover = makeHandover(t);
  const root = handover.run.projectRoot;
  const readNames = (): readonly string[] =>
    readdirSync(root).filter((name) => name.toLowerCase() === 'kept.md');

  runGit(['mv', 'kept.md', 'KEPT.md'], root);

  assert.equal(undo(handover, FIRST_UNDO).kind, 'undone');
  assert.deepEqual(readNames(), ['kept.md']);
  assert.equal(undo(handover, SECOND_UNDO).kind, 'undone');
  assert.deepEqual(readNames(), ['KEPT.md']);
});

test('gives a folder the run renamed in letter case alone its name of each state', (t) => {
  const handover = makeHandover(t, true, (root) => {
    mkdirSync(join(root, 'guide'));
    writeFileSync(join(root, 'guide', 'page.md'), 'handover\n');
    runGit(['add', 'guide'], root);
  });
  const root = handover.run.projectRoot;

  workAsTheRun(handover);
  runGit(['mv', 'guide', 'aside'], root);
  runGit(['mv', 'aside', 'GUIDE'], root);

  assert.equal(undo(handover, FIRST_UNDO).kind, 'undone');
  assert.equal(readText(join(root, 'guide', 'page.md')), 'handover\n');
  assert.equal(undo(handover, SECOND_UNDO).kind, 'undone');
  assert.ok(readdirSync(root).includes('GUIDE'));
  assert.deepEqual(readdirSync(join(root, 'GUIDE')), ['page.md']);
});

test('gives back an ignored file that stood in the place of one of another letter case', (t) => {
  const handover = makeHandover(t);
  const root = handover.run.projectRoot;

  workAsTheRun(handover);
  runGit(['mv', 'tracked.md', 'aside.md'], root);
  runGit(['rm', '--quiet', '--cached', 'aside.md'], root);
  renameSync(join(root, 'aside.md'), join(root, 'TRACKED.md'));
  writeFileSync(join(root, 'TRACKED.md'), 'run\n');
  appendFileSync(join(root, '.gitignore'), 'TRACKED.md\n');

  assert.equal(undo(handover, FIRST_UNDO).kind, 'undone');
  assert.equal(readText(join(root, 'tracked.md')), 'staged\n');
  assert.equal(undo(handover, SECOND_UNDO).kind, 'undone');
  assert.equal(readText(join(root, 'TRACKED.md')), 'run\n');
  assert.deepEqual(
    readdirSync(root).filter((name) => name.toLowerCase() === 'tracked.md'), ['TRACKED.md'],
  );
});

test('gives back an ignored file of a folder renamed in letter case alone', (t) => {
  const handover = makeHandover(t, true, (root) => {
    mkdirSync(join(root, 'guide'));
    writeFileSync(join(root, 'guide', 'page.md'), 'handover\n');
    runGit(['add', 'guide'], root);
  });
  const root = handover.run.projectRoot;

  workAsTheRun(handover);
  runGit(['rm', '--quiet', '--cached', 'guide/page.md'], root);
  renameSync(join(root, 'guide'), join(root, 'aside'));
  renameSync(join(root, 'aside'), join(root, 'GUIDE'));
  writeFileSync(join(root, 'GUIDE', 'page.md'), 'run\n');
  appendFileSync(join(root, '.gitignore'), 'GUIDE\n');

  assert.equal(undo(handover, FIRST_UNDO).kind, 'undone');
  assert.equal(readText(join(root, 'guide', 'page.md')), 'handover\n');
  assert.equal(undo(handover, SECOND_UNDO).kind, 'undone');
  assert.equal(readText(join(root, 'GUIDE', 'page.md')), 'run\n');
});

test('refuses to delete an ignored folder named as a file but for letter case', CASELESS, (t) => {
  const handover = makeHandover(t, true, (root) => {
    writeFileSync(join(root, 'BUILD'), 'handover\n');
  });
  const root = handover.run.projectRoot;

  workAsTheRun(handover);
  runGit(['rm', '--quiet', 'BUILD'], root);
  mkdirSync(join(root, 'build'));
  writeFileSync(join(root, 'build', 'out.log'), 'run\n');

  assert.equal(undo(handover, FIRST_UNDO).kind, 'refused');
  assert.equal(readText(join(root, 'build', 'out.log')), 'run\n');
});

test('refuses to delete a repository named as a file but for letter case', CASELESS, (t) => {
  const handover = makeHandover(t, true, (root) => {
    writeFileSync(join(root, 'VENDOR'), 'handover\n');
  });
  const root = handover.run.projectRoot;

  workAsTheRun(handover);
  runGit(['rm', '--quiet', 'VENDOR'], root);
  nestVendor(root);

  assert.equal(undo(handover, FIRST_UNDO).kind, 'refused');
  assert.equal(existsSync(join(root, 'vendor', '.git')), true);
});

test('refuses to delete an ignored link named as a folder but for letter case', CASELESS, (t) => {
  const handover = makeHandover(t, true, (root) => {
    mkdirSync(join(root, 'GUIDE'));
    writeFileSync(join(root, 'GUIDE', 'page.md'), 'handover\n');
  });
  const root = handover.run.projectRoot;
  const elsewhere = makeTempDir(t);

  workAsTheRun(handover);
  runGit(['rm', '--quiet', '-r', 'GUIDE'], root);
  symlinkSync(elsewhere, join(root, 'guide'));
  appendFileSync(join(root, '.gitignore'), 'guide\n');

  assert.equal(undo(handover, FIRST_UNDO).kind, 'refused');
  assert.equal(readlinkSync(join(root, 'guide')), elsewhere);
});

test('undoes twice a run that renamed a link in letter case alone', (t) => {
  const handover = makeHandover(t, true, (root) => {
    symlinkSync('kept.md', join(root, 'link'));
    runGit(['add', 'link'], root);
  });
  const root = handover.run.projectRoot;

  runGit(['mv', 'link', 'LINK'], root);

  assert.equal(undo(handover, FIRST_UNDO).kind, 'undone');
  assert.equal(undo(handover, SECOND_UNDO).kind, 'undone');
  assert.equal(readlinkSync(join(root, 'LINK')), 'kept.md');
});

test('undoes again when git no longer has the commit the first undo restored', (t) => {
  const handover = makeHandover(t);
  const path = join(handover.run.state.runDirectory, 'refs_end.json');

  workAsTheRun(handover);

  const during = readSnapshot(handover);

  undo(handover, FIRST_UNDO);

  const end = readEndPoint(path);

  assert.ok(end !== undefined);
  writeEndPoint(path, { ...end, restored: PRUNED });

  assert.equal(undo(handover, SECOND_UNDO).kind, 'undone');
  assert.deepEqual(readSnapshot(handover), during);
});

test('leaves out the first copy of a file the run created, then changed', (t) => {
  const handover = makeHandover(t);
  const before = readSnapshot(handover);
  const created = join(realpathSync(handover.run.projectRoot), 'src', 'new.ts');

  workAsTheRun(handover);
  mkdirSync(dirname(created));
  writeFileSync(created, 'version 1\n');
  backUp(handover, created);
  writeFileSync(created, 'version 2\n');

  const outcome = undo(handover, FIRST_UNDO);

  assert.deepEqual(
    [outcome.kind === 'undone' ? outcome.restored : outcome.reason, existsSync(created)],
    [[handover.ignored, handover.outside], false],
  );
  assert.deepEqual(readSnapshot(handover), before);
});

test('puts back a file the handover\'s rules ignore after the run changed the rules', (t) => {
  const handover = makeHandover(t);
  const before = readSnapshot(handover);

  workAsTheRun(handover);
  writeFileSync(join(handover.run.projectRoot, '.gitignore'), 'other\n');

  const outcome = undo(handover, FIRST_UNDO);

  assert.deepEqual(
    [outcome.kind === 'undone' ? outcome.restored : outcome.reason, readSnapshot(handover)],
    [[handover.ignored, handover.outside], before],
  );
});

test('puts back a directory that ignored itself and that the run removed whole', (t) => {
  const handover = makeHandover(t, true, (root) => {
    mkdirSync(join(root, '.cache'));
    writeFileSync(join(root, '.cache', '.gitignore'), '*\n');
    writeFileSync(join(root, '.cache', 'data'), 'handover\n');
  });
  const cache = join(realpathSync(handover.run.projectRoot), '.cache');

  workAsTheRun(handover);
  backUp(handover, join(cache, 'data'));
  backUp(handover, join(cache, '.gitignore'));
  rmSync(cache, { recursive: true });
  undo(handover, FIRST_UNDO);

  assert.deepEqual(
    [readFileSync(join(cache, 'data'), 'utf8'), readFileSync(join(cache, '.gitignore'), 'utf8')],
    ['handover\n', '*\n'],
  );
});

test('leaves out a file the run made and removed under rules git would have seen', (t) => {
  const handover = makeHandover(t);
  const build = join(realpathSync(handover.run.projectRoot), 'build');

  workAsTheRun(handover);
  mkdirSync(build);
  writeFileSync(join(build, '.gitignore'), '*.o\n');
  writeFileSync(join(build, 'a.o'), 'run\n');
  backUp(handover, join(build, '.gitignore'));
  backUp(handover, join(build, 'a.o'));
  rmSync(build, { recursive: true });
  undo(handover, FIRST_UNDO);

  assert.equal(existsSync(build), false);
});

test('refuses to delete an ignored folder that stands where the handover had a file', (t) => {
  const handover = makeHandover(t, true, (root) => {
    writeFileSync(join(root, 'out'), 'handover\n');
  });
  const root = handover.run.projectRoot;

  workAsTheRun(handover);
  rmSync(join(root, 'out'));
  mkdirSync(join(root, 'out'));
  writeFileSync(join(root, '.gitignore'), 'out/\n');
  writeFileSync(join(root, 'out', 'notes'), 'the only copy\n');

  const before = readSnapshot(handover);
  const outcome = undo(handover, FIRST_UNDO);

  assert.deepEqual([outcome, readSnapshot(handover)], [{
    kind: 'refused',
    reason: `${ join(root, 'out') } holds files git ignores and stands where the restore puts `
      + 'other files, so the undo would delete it for good; move it away, then type /afk undo '
      + 'again; the undo changed nothing',
  }, before]);
  assert.equal(readFileSync(join(root, 'out', 'notes'), 'utf8'), 'the only copy\n');
});

test('refuses to delete an ignored file that stands where the handover had a folder', (t) => {
  const handover = makeHandover(t, true, (root) => {
    mkdirSync(join(root, 'guide'));
    writeFileSync(join(root, 'guide', 'page.md'), 'handover\n');
  });
  const guide = join(handover.run.projectRoot, 'guide');

  workAsTheRun(handover);
  rmSync(guide, { recursive: true });
  writeFileSync(join(handover.run.projectRoot, '.gitignore'), 'guide\n');
  writeFileSync(guide, 'the only copy\n');

  assert.equal(undo(handover, FIRST_UNDO).kind, 'refused');
  assert.equal(readFileSync(guide, 'utf8'), 'the only copy\n');
});

test('refuses to delete an ignored link that stands where the handover had a folder', (t) => {
  const handover = makeHandover(t, true, (root) => {
    mkdirSync(join(root, 'guide'));
    writeFileSync(join(root, 'guide', 'page.md'), 'handover\n');
  });
  const root = handover.run.projectRoot;
  const elsewhere = makeTempDir(t);

  workAsTheRun(handover);
  rmSync(join(root, 'guide'), { recursive: true });
  writeFileSync(join(elsewhere, 'page.md'), 'moved\n');
  symlinkSync(elsewhere, join(root, 'guide'));
  writeFileSync(join(root, '.gitignore'), 'guide\n');

  assert.equal(undo(handover, FIRST_UNDO).kind, 'refused');
  assert.equal(readFileSync(join(root, 'guide', 'page.md'), 'utf8'), 'moved\n');
});

test('undoes a run in a project with a nested repository that ignores files of its own', (t) => {
  const handover = makeHandover(t, true, (root) => {
    mkdirSync(join(root, 'vendor', 'node_modules'), { recursive: true });
    writeFileSync(join(root, 'vendor', '.gitignore'), 'node_modules/\n');
    writeFileSync(join(root, 'vendor', 'node_modules', 'x'), 'ignored\n');
    runGit(['init', '--quiet'], join(root, 'vendor'));
    runGit(['add', '.gitignore'], join(root, 'vendor'));
    runGit([...NESTED_IDENTITY, 'commit', '--quiet', '--message', 'nested'], join(root, 'vendor'));
  });
  const ignored = join(handover.run.projectRoot, 'vendor', 'node_modules', 'x');

  workAsTheRun(handover);

  assert.equal(undo(handover, FIRST_UNDO).kind, 'undone');
  assert.equal(undo(handover, SECOND_UNDO).kind, 'undone');
  assert.equal(readFileSync(ignored, 'utf8'), 'ignored\n');
});

test('undoes, and undoes again, a run that began to ignore a nested repository', (t) => {
  const handover = makeHandover(t, true, nestVendor);
  const root = handover.run.projectRoot;

  workAsTheRun(handover);
  runGit(['rm', '--quiet', '--cached', 'vendor'], root);
  appendFileSync(join(root, '.gitignore'), 'vendor/\n');

  assert.equal(undo(handover, FIRST_UNDO).kind, 'undone');
  assert.equal(undo(handover, SECOND_UNDO).kind, 'undone');
  assert.equal(readFileSync(join(root, 'vendor', 'lib.c'), 'utf8'), 'nested\n');
});

test('undoes, and undoes again, a run that stopped ignoring a nested repository', (t) => {
  const handover = makeHandover(t, true, (root) => {
    nestVendor(root);
    appendFileSync(join(root, '.gitignore'), 'vendor/\n');
  });
  const root = handover.run.projectRoot;
  const rules = readFileSync(join(root, '.gitignore'), 'utf8');

  writeFileSync(join(root, '.gitignore'), rules.replace('vendor/\n', ''));
  workAsTheRun(handover);

  assert.equal(undo(handover, FIRST_UNDO).kind, 'undone');
  assert.equal(undo(handover, SECOND_UNDO).kind, 'undone');
  assert.equal(readFileSync(join(root, 'vendor', 'lib.c'), 'utf8'), 'nested\n');
});

test('refuses to delete an ignored link above the place of a nested repository', (t) => {
  const handover = makeHandover(t, true, (root) => {
    mkdirSync(join(root, 'libs'));
    nestVendor(join(root, 'libs'));
  });
  const root = handover.run.projectRoot;
  const elsewhere = makeTempDir(t);

  workAsTheRun(handover);
  runGit(['rm', '--quiet', '--cached', 'libs/vendor'], root);
  rmSync(join(root, 'libs'), { recursive: true });
  symlinkSync(elsewhere, join(root, 'libs'));
  appendFileSync(join(root, '.gitignore'), 'libs\n');

  assert.equal(undo(handover, FIRST_UNDO).kind, 'refused');
  assert.equal(readlinkSync(join(root, 'libs')), elsewhere);
});

test('refuses to delete a nested repository that stands where the handover had a file', (t) => {
  const handover = makeHandover(t, true, (root) => {
    writeFileSync(join(root, 'vendor'), 'handover\n');
  });
  const root = handover.run.projectRoot;

  workAsTheRun(handover);
  rmSync(join(root, 'vendor'));
  nestVendor(root);
  runGit(['rm', '--quiet', '--cached', 'vendor'], root);

  assert.equal(undo(handover, FIRST_UNDO).kind, 'refused');
  assert.equal(existsSync(join(root, 'vendor', '.git')), true);
});

test('refuses to delete a nested repository the run added in the place of a file', (t) => {
  const handover = makeHandover(t, true, (root) => {
    writeFileSync(join(root, 'vendor'), 'handover\n');
  });
  const root = handover.run.projectRoot;

  workAsTheRun(handover);
  rmSync(join(root, 'vendor'));
  nestVendor(root);
  runGit(['add', 'vendor'], root);

  assert.equal(undo(handover, FIRST_UNDO).kind, 'refused');
  assert.equal(existsSync(join(root, 'vendor', '.git')), true);
});

test('removes at a second undo a file the run deleted from a folder that ignores itself', (t) => {
  const handover = makeHandover(t, true, (root) => {
    mkdirSync(join(root, 'htmlcov'));
    writeFileSync(join(root, 'htmlcov', 'old.html'), 'handover\n');
    runGit(['add', 'htmlcov'], root);
  });
  const root = handover.run.projectRoot;
  const old = join(root, 'htmlcov', 'old.html');

  workAsTheRun(handover);
  runGit(['rm', '--quiet', 'htmlcov/old.html'], root);
  mkdirSync(join(root, 'htmlcov'), { recursive: true });
  writeFileSync(join(root, 'htmlcov', '.gitignore'), '*\n');

  assert.equal(undo(handover, FIRST_UNDO).kind, 'undone');
  assert.equal(readFileSync(old, 'utf8'), 'handover\n');
  assert.equal(undo(handover, SECOND_UNDO).kind, 'undone');
  assert.equal(existsSync(old), false);
});

test('removes at a second undo a deleted file that an inner ignore file had shown', (t) => {
  const handover = makeHandover(t, true, (root) => {
    mkdirSync(join(root, 'pkg', 'sub'), { recursive: true });
    writeFileSync(join(root, 'pkg', '.gitignore'), '.gitignore\ndata\n');
    writeFileSync(join(root, 'pkg', 'sub', '.gitignore'), '!data\n');
    writeFileSync(join(root, 'pkg', 'sub', 'data'), 'handover\n');
  });
  const root = handover.run.projectRoot;
  const data = join(root, 'pkg', 'sub', 'data');

  workAsTheRun(handover);
  runGit(['rm', '--quiet', 'pkg/sub/data'], root);

  assert.equal(undo(handover, FIRST_UNDO).kind, 'undone');
  assert.equal(readText(data), 'handover\n');
  assert.equal(undo(handover, SECOND_UNDO).kind, 'undone');
  assert.equal(existsSync(data), false);
});

test('writes nothing through a .gitignore the handover held as a link to nowhere', (t) => {
  const rules = join(makeTempDir(t), 'rules');
  const handover = makeHandover(t, true, (root) => {
    mkdirSync(join(root, '.cache'));
    symlinkSync(rules, join(root, '.cache', '.gitignore'));
  });
  const root = handover.run.projectRoot;
  const data = join(realpathSync(root), '.cache', 'data');

  workAsTheRun(handover);
  runGit(['rm', '--quiet', '.cache/.gitignore'], root);
  mkdirSync(join(root, '.cache'), { recursive: true });
  writeFileSync(join(root, '.cache', '.gitignore'), '*\n');
  writeFileSync(data, 'run\n');
  backUp(handover, data);

  assert.equal(undo(handover, FIRST_UNDO).kind, 'undone');
  assert.equal(existsSync(rules), false);
  assert.equal(readlinkSync(join(root, '.cache', '.gitignore')), rules);
});

test('gives back at a second undo a folder whose rules the run made to ignore it', (t) => {
  const handover = makeHandover(t, true, (root) => {
    mkdirSync(join(root, '.cache'));
    writeFileSync(join(root, '.cache', '.gitignore'), '*.log\n');
    writeFileSync(join(root, '.cache', 'data'), 'handover\n');
  });
  const root = handover.run.projectRoot;
  const rules = join(root, '.cache', '.gitignore');
  const data = join(root, '.cache', 'data');

  workAsTheRun(handover);
  runGit(['rm', '--quiet', '-r', '--cached', '.cache'], root);
  writeFileSync(rules, '*\n');
  writeFileSync(data, 'run\n');

  assert.equal(undo(handover, FIRST_UNDO).kind, 'undone');
  assert.deepEqual([rules, data].map(readText), ['*.log\n', 'handover\n']);
  assert.equal(undo(handover, SECOND_UNDO).kind, 'undone');
  assert.deepEqual([rules, data].map(readText), ['*\n', 'run\n']);
});

test('puts back a folder that ignored itself until the run changed its rules', (t) => {
  const handover = makeHandover(t, true, (root) => {
    mkdirSync(join(root, '.cache'));
    writeFileSync(join(root, '.cache', '.gitignore'), '*\n');
    writeFileSync(join(root, '.cache', 'data'), 'handover\n');
  });
  const root = handover.run.projectRoot;
  const rules = join(realpathSync(root), '.cache', '.gitignore');
  const data = join(realpathSync(root), '.cache', 'data');

  workAsTheRun(handover);
  backUp(handover, rules);
  writeFileSync(rules, '*.log\n');
  backUp(handover, data);
  writeFileSync(data, 'run\n');

  assert.equal(undo(handover, FIRST_UNDO).kind, 'undone');
  assert.deepEqual([rules, data].map(readText), ['*\n', 'handover\n']);
});

test('undoes a run that put a folder with rules in the place of a file of rules', (t) => {
  const handover = makeHandover(t);
  const root = handover.run.projectRoot;
  const rules = join(root, '.gitignore');

  rmSync(rules);
  mkdirSync(rules);
  writeFileSync(join(rules, '.gitignore'), 'x\n');
  writeFileSync(join(root, 'kept.md'), 'run\n');

  assert.equal(undo(handover, FIRST_UNDO).kind, 'undone');
  assert.deepEqual([readText(rules), readText(join(root, 'kept.md'))], ['*.log\n', 'handover\n']);
});

test('leaves a file the run never touched in a folder whose rules the run deleted', (t) => {
  const handover = makeHandover(t, true, (root) => {
    mkdirSync(join(root, '.cache'));
    writeFileSync(join(root, '.cache', '.gitignore'), '*\n');
    writeFileSync(join(root, '.cache', 'model.bin'), 'handover\n');
  });
  const root = realpathSync(handover.run.projectRoot);
  const rules = join(root, '.cache', '.gitignore');

  workAsTheRun(handover);
  backUp(handover, rules);
  rmSync(rules);

  assert.equal(undo(handover, FIRST_UNDO).kind, 'undone');
  assert.equal(readText(rules), '*\n');
  assert.equal(readText(join(root, '.cache', 'model.bin')), 'handover\n');
});

test('leaves an ignored file of the handover that the run added by force', (t) => {
  const handover = makeHandover(t, true, (root) => {
    mkdirSync(join(root, '.cache'));
    writeFileSync(join(root, '.cache', '.gitignore'), '*\n');
    writeFileSync(join(root, '.cache', 'data'), 'handover\n');
  });
  const root = handover.run.projectRoot;

  workAsTheRun(handover);
  runGit(['add', '--force', '.cache'], root);

  assert.equal(undo(handover, FIRST_UNDO).kind, 'undone');
  assert.equal(readText(join(root, '.cache', '.gitignore')), '*\n');
  assert.equal(readText(join(root, '.cache', 'data')), 'handover\n');
});

test('puts back a file that only an ignore file an outer one ignores had kept from git', (t) => {
  const handover = makeHandover(t, true, (root) => {
    mkdirSync(join(root, 'pkg', 'sub'), { recursive: true });
    writeFileSync(join(root, 'pkg', '.gitignore'), '.gitignore\n');
    writeFileSync(join(root, 'pkg', 'sub', '.gitignore'), 'data\n');
    writeFileSync(join(root, 'pkg', 'sub', 'data'), 'handover\n');
  });
  const root = realpathSync(handover.run.projectRoot);
  const rules = join(root, 'pkg', 'sub', '.gitignore');
  const data = join(root, 'pkg', 'sub', 'data');

  workAsTheRun(handover);
  backUp(handover, rules);
  writeFileSync(rules, '*.log\n');
  backUp(handover, data);
  writeFileSync(data, 'run\n');

  assert.equal(undo(handover, FIRST_UNDO).kind, 'undone');
  assert.deepEqual([rules, data].map(readText), ['data\n', 'handover\n']);
});

test('leaves an ignored file that an ignore file the run made would show', (t) => {
  const handover = makeHandover(t, true, (root) => {
    mkdirSync(join(root, 'data'));
    writeFileSync(join(root, 'data', 'model.log'), 'handover\n');
  });
  const root = handover.run.projectRoot;

  workAsTheRun(handover);
  writeFileSync(join(root, 'data', '.gitignore'), '*\n!model.log\n');

  assert.equal(undo(handover, FIRST_UNDO).kind, 'undone');
  assert.equal(readText(join(root, 'data', 'model.log')), 'handover\n');
});

test('leaves a file that a new ignore file shows below the one that had hidden it', (t) => {
  const handover = makeHandover(t, true, (root) => {
    mkdirSync(join(root, 'pkg', 'sub'), { recursive: true });
    writeFileSync(join(root, 'pkg', '.gitignore'), '.gitignore\ndata\n');
    writeFileSync(join(root, 'pkg', 'sub', 'data'), 'handover\n');
  });
  const root = handover.run.projectRoot;

  workAsTheRun(handover);
  writeFileSync(join(root, 'pkg', 'sub', '.gitignore'), '!data\n');

  assert.equal(undo(handover, FIRST_UNDO).kind, 'undone');
  assert.equal(readText(join(root, 'pkg', 'sub', 'data')), 'handover\n');
});

test('leaves a file whose ignore file a new one above it shows', (t) => {
  const handover = makeHandover(t, true, (root) => {
    mkdirSync(join(root, 'pkg', 'lib', 'sub'), { recursive: true });
    writeFileSync(join(root, 'pkg', '.gitignore'), '.gitignore\n');
    writeFileSync(join(root, 'pkg', 'lib', 'sub', '.gitignore'), 'data\n');
    writeFileSync(join(root, 'pkg', 'lib', 'sub', 'data'), 'handover\n');
  });
  const root = realpathSync(handover.run.projectRoot);
  const rules = join(root, 'pkg', 'lib', 'sub', '.gitignore');

  workAsTheRun(handover);
  writeFileSync(join(root, 'pkg', 'lib', '.gitignore'), '!sub/.gitignore\n');
  backUp(handover, rules);
  writeFileSync(rules, '*.log\n');

  assert.equal(undo(handover, FIRST_UNDO).kind, 'undone');
  assert.equal(readText(rules), 'data\n');
  assert.equal(readText(join(root, 'pkg', 'lib', 'sub', 'data')), 'handover\n');
});

test('leaves at a second undo an ignored file added by force after the first', (t) => {
  const handover = makeHandover(t);
  const root = handover.run.projectRoot;

  workAsTheRun(handover);
  writeFileSync(join(root, 'env.log'), 'run\n');

  assert.equal(undo(handover, FIRST_UNDO).kind, 'undone');
  runGit(['add', '--force', 'env.log'], root);
  assert.equal(undo(handover, SECOND_UNDO).kind, 'undone');
  assert.equal(readText(join(root, 'env.log')), 'run\n');
});

test('leaves at a second undo a file only its own folder ignores, added after the first', (t) => {
  const handover = makeHandover(t, true, (root) => {
    mkdirSync(join(root, '.cache'));
    writeFileSync(join(root, '.cache', '.gitignore'), '*\n');
    writeFileSync(join(root, '.cache', 'data'), 'handover\n');
  });
  const root = handover.run.projectRoot;

  workAsTheRun(handover);

  assert.equal(undo(handover, FIRST_UNDO).kind, 'undone');
  runGit(['add', '--force', '.cache/data'], root);
  assert.equal(undo(handover, SECOND_UNDO).kind, 'undone');
  assert.equal(readText(join(root, '.cache', 'data')), 'handover\n');
});

test('leaves at a second undo an ignored file the run made where the index held one', (t) => {
  const handover = makeHandover(t, true, (root) => {
    mkdirSync(join(root, '.cache'));
    writeFileSync(join(root, '.cache', 'data'), 'handover\n');
    runGit(['add', '.cache/data'], root);
    rmSync(join(root, '.cache', 'data'));
  });
  const root = handover.run.projectRoot;

  workAsTheRun(handover);
  mkdirSync(join(root, '.cache'), { recursive: true });
  writeFileSync(join(root, '.cache', '.gitignore'), '*\n');
  writeFileSync(join(root, '.cache', 'data'), 'run\n');

  assert.equal(undo(handover, FIRST_UNDO).kind, 'undone');
  assert.equal(undo(handover, SECOND_UNDO).kind, 'undone');
  assert.equal(readText(join(root, '.cache', 'data')), 'run\n');
});

test('keeps through two undos an ignored file whose folder showed it until the run', (t) => {
  const handover = makeHandover(t, true, (root) => {
    mkdirSync(join(root, 'data'));
    writeFileSync(join(root, 'data', '.gitignore'), '*\n!model.log\n');
    writeFileSync(join(root, 'data', 'model.log'), 'handover\n');
  });
  const root = realpathSync(handover.run.projectRoot);
  const rules = join(root, 'data', '.gitignore');

  workAsTheRun(handover);
  runGit(['rm', '--quiet', '-r', '--cached', 'data'], root);
  backUp(handover, rules);
  rmSync(rules);

  assert.equal(undo(handover, FIRST_UNDO).kind, 'undone');
  assert.equal(undo(handover, SECOND_UNDO).kind, 'undone');
  assert.equal(readText(join(root, 'data', 'model.log')), 'handover\n');
});

test('keeps at a second undo a file of a folder that began to ignore itself', (t) => {
  const handover = makeHandover(t, true, (root) => {
    mkdirSync(join(root, '.cache'));
    writeFileSync(join(root, '.cache', 'data'), 'handover\n');
    runGit(['add', '.cache/data'], root);
  });
  const root = handover.run.projectRoot;
  const data = join(root, '.cache', 'data');

  workAsTheRun(handover);
  runGit(['rm', '--quiet', '--cached', '.cache/data'], root);
  writeFileSync(join(root, '.cache', '.gitignore'), '*\n');
  writeFileSync(data, 'run\n');

  assert.equal(undo(handover, FIRST_UNDO).kind, 'undone');
  assert.equal(readFileSync(data, 'utf8'), 'handover\n');
  assert.equal(undo(handover, SECOND_UNDO).kind, 'undone');
  assert.equal(readFileSync(data, 'utf8'), 'run\n');
});

test('undoes, and undoes again, a run that put a file in the place of a directory', (t) => {
  const handover = makeHandover(t, true, (root) => {
    mkdirSync(join(root, 'guide'));
    writeFileSync(join(root, 'guide', 'page.md'), 'handover\n');
  });
  const guide = join(handover.run.projectRoot, 'guide');

  workAsTheRun(handover);
  rmSync(guide, { recursive: true });
  writeFileSync(guide, 'run\n');
  undo(handover, FIRST_UNDO);

  const first = readFileSync(join(guide, 'page.md'), 'utf8');

  undo(handover, SECOND_UNDO);

  assert.deepEqual([first, readFileSync(guide, 'utf8')], ['handover\n', 'run\n']);
});

test('gives back at a second undo a file git ignores since the handover', (t) => {
  const handover = makeHandover(t, true, (root) => {
    writeFileSync(join(root, 'settings.txt'), 'handover\n');
    runGit(['add', 'settings.txt'], root);
    runGit(['commit', '-q', '-m', 'settings'], root);
  });
  const root = handover.run.projectRoot;
  const settings = join(root, 'settings.txt');

  workAsTheRun(handover);
  runGit(['rm', '-q', '--cached', 'settings.txt'], root);
  writeFileSync(join(root, '.gitignore'), 'settings.txt\n');
  writeFileSync(settings, 'the person\'s only copy\n');
  undo(handover, FIRST_UNDO);

  const first = readFileSync(settings, 'utf8');

  undo(handover, SECOND_UNDO);

  assert.deepEqual(
    [first, readFileSync(settings, 'utf8')],
    ['handover\n', 'the person\'s only copy\n'],
  );
});

test('puts back a file in a directory that ignores itself, as the restore leaves it', (t) => {
  const handover = makeHandover(t, true, (root) => {
    mkdirSync(join(root, '.cache'));
    writeFileSync(join(root, '.cache', '.gitignore'), '*\n');
    writeFileSync(join(root, '.cache', 'data'), 'handover\n');
  });
  const cached = join(realpathSync(handover.run.projectRoot), '.cache', 'data');

  workAsTheRun(handover);
  backUp(handover, cached);
  writeFileSync(cached, 'run\n');
  undo(handover, FIRST_UNDO);

  assert.equal(readFileSync(cached, 'utf8'), 'handover\n');
});

test('puts back the first copy of a file the run created when its own rule ignores it', (t) => {
  const handover = makeHandover(t);
  const created = join(realpathSync(handover.run.projectRoot), 'notes.tmp');

  workAsTheRun(handover);
  writeFileSync(created, 'version 1\n');
  backUp(handover, created);
  writeFileSync(created, 'version 2\n');
  writeFileSync(join(handover.run.projectRoot, '.gitignore'), '*.log\n*.tmp\n');
  undo(handover, FIRST_UNDO);

  assert.equal(readFileSync(created, 'utf8'), 'version 1\n');
});

test('leaves out the first copy of a file the run created and added, though ignored', (t) => {
  const handover = makeHandover(t);
  const created = join(realpathSync(handover.run.projectRoot), 'notes.tmp');

  workAsTheRun(handover);
  writeFileSync(created, 'version 1\n');
  backUp(handover, created);
  writeFileSync(created, 'version 2\n');
  writeFileSync(join(handover.run.projectRoot, '.gitignore'), '*.log\n*.tmp\n');
  runGit(['add', '--force', 'notes.tmp'], handover.run.projectRoot);
  undo(handover, FIRST_UNDO);

  assert.equal(existsSync(created), false);
});

test('puts back the first copy of a file in a repository the run nested', (t) => {
  const handover = makeHandover(t);
  const created = join(realpathSync(handover.run.projectRoot), 'lib', 'x.c');

  workAsTheRun(handover);
  mkdirSync(dirname(created));
  runGit(['init', '--quiet'], dirname(created));
  runGit(
    [...NESTED_IDENTITY, 'commit', '--quiet', '--allow-empty', '--message', 'nested'],
    dirname(created),
  );
  writeFileSync(created, 'version 1\n');
  backUp(handover, created);
  writeFileSync(created, 'version 2\n');
  undo(handover, FIRST_UNDO);

  assert.equal(readFileSync(created, 'utf8'), 'version 1\n');
});

test('skips a copy whose parent directory the run made a link, and undoes the rest', (t) => {
  const handover = makeHandover(t);
  const before = readSnapshot(handover);
  const root = realpathSync(handover.run.projectRoot);
  const created = join(root, 'gen', 'x.txt');

  workAsTheRun(handover);
  mkdirSync(dirname(created));
  writeFileSync(created, 'version 1\n');
  backUp(handover, created);
  rmSync(dirname(created), { recursive: true });
  symlinkSync(makeTempDir(t), dirname(created));

  const outcome = undo(handover, FIRST_UNDO);

  assert.deepEqual(
    [outcome.kind === 'undone' ? outcome.skipped : outcome.reason, readSnapshot(handover)],
    [
      [{
        original: created,
        reason: 'a parent directory is no longer the directory the backup recorded',
      }],
      before,
    ],
  );
});

test('puts back a file of a repository nested in the project at the handover', (t) => {
  const handover = makeHandover(t, true, (root) => {
    mkdirSync(join(root, 'vendor'));
    writeFileSync(join(root, 'vendor', 'lib.c'), 'nested\n');
    runGit(['init', '--quiet'], join(root, 'vendor'));
    runGit(['add', '--all'], join(root, 'vendor'));
    runGit([...NESTED_IDENTITY, 'commit', '--quiet', '--message', 'nested'], join(root, 'vendor'));
  });
  const nested = join(realpathSync(handover.run.projectRoot), 'vendor', 'lib.c');

  workAsTheRun(handover);
  backUp(handover, nested);
  writeFileSync(nested, 'run\n');
  undo(handover, FIRST_UNDO);

  assert.equal(readFileSync(nested, 'utf8'), 'nested\n');
});

test('refuses an undo in the middle of a merge with conflicts and changes nothing', (t) => {
  const handover = makeHandover(t);
  const root = handover.run.projectRoot;

  workAsTheRun(handover);
  runGit(['checkout', '--quiet', '-b', 'feat/other', 'feat/afk-work~2'], root);
  writeFileSync(join(root, 'tracked.md'), 'other\n');
  runGit(['commit', '--quiet', '--all', '--message', 'other'], root);
  runGit(['checkout', '--quiet', 'feat/afk-work'], root);
  assert.throws(() => runGit(['merge', '--quiet', 'feat/other'], root));

  const refs = read(root, ['for-each-ref', '--format=%(refname) %(objectname)']);

  assert.deepEqual(
    [
      undo(handover, FIRST_UNDO),
      read(root, ['for-each-ref', '--format=%(refname) %(objectname)']),
      read(root, ['ls-files', '--unmerged', '--', 'tracked.md']) !== '',
      existsSync(join(root, '.git', 'MERGE_HEAD')),
    ],
    [
      {
        kind: 'refused',
        reason: '/afk undo does not run while a merge is in progress; '
          + 'end it with git merge --abort, then type /afk undo again',
      },
      refs,
      true,
      true,
    ],
  );
});

test('refuses an undo while a rebase, am, cherry-pick, revert or bisect is in progress', (t) => {
  const handover = makeHandover(t);
  const git = join(handover.run.projectRoot, '.git');
  const states = [
    { path: 'rebase-merge', name: 'a rebase', command: 'git rebase --abort' },
    { path: 'rebase-apply/applying', name: 'an am session', command: 'git am --abort' },
    { path: 'rebase-apply/patch', name: 'a rebase', command: 'git rebase --abort' },
    { path: 'CHERRY_PICK_HEAD', name: 'a cherry-pick', command: 'git cherry-pick --abort' },
    { path: 'REVERT_HEAD', name: 'a revert', command: 'git revert --abort' },
    { path: 'BISECT_LOG', name: 'a bisect', command: 'git bisect reset' },
  ];

  workAsTheRun(handover);

  const reasons = states.map(({ path }) => {
    mkdirSync(dirname(join(git, path)), { recursive: true });
    writeFileSync(join(git, path), '');

    const outcome = undo(handover, FIRST_UNDO);

    rmSync(join(git, path.split('/')[0] ?? path), { recursive: true });

    return outcome.kind === 'refused' ? outcome.reason : outcome.kind;
  });

  assert.deepEqual(reasons, states.map(({ name, command }) =>
    `/afk undo does not run while ${ name } is in progress; `
      + `end it with ${ command }, then type /afk undo again`));
});

test('brings back a tag whose name the run made a directory, and the run\'s tag again', (t) => {
  const handover = makeHandover(t, true, tagRelease);
  const before = readSnapshot(handover);

  workAsTheRun(handover);
  moveRelease(handover);

  const end = readSnapshot(handover);

  undo(handover, FIRST_UNDO);

  const first = readSnapshot(handover);

  undo(handover, SECOND_UNDO);

  const second = readSnapshot(handover);

  undo(handover, THIRD_UNDO);

  assert.deepEqual([first, second, readSnapshot(handover)], [before, end, before]);
});

test('finishes an undo that stopped after it deleted refs, before it created others', (t) => {
  const handover = makeHandover(t, true, tagRelease);
  const before = readSnapshot(handover);
  const root = handover.run.projectRoot;

  workAsTheRun(handover);
  moveRelease(handover);

  const marker = refuseRefs(t, root, ' refs/tags/release$');

  assert.throws(() => undo(handover, FIRST_UNDO), /update-ref/u);

  const stopped = read(root, ['for-each-ref', '--format=%(refname)', 'refs/tags/']);

  rmSync(marker);

  const outcome = undo(handover, SECOND_UNDO);

  assert.deepEqual(
    [
      stopped,
      outcome.kind === 'undone' ? outcome.resumed : outcome.reason,
      readSnapshot(handover),
    ],
    [
      'refs/tags/v1',
      `${ getRestorePointRef(handover.run.state.runId) }/resume_2026-11-30T22-00-01Z`,
      before,
    ],
  );
});

test('finishes an undo that stopped while it moved its refs to end/', (t) => {
  const handover = makeHandover(t);
  const before = readSnapshot(handover);
  const { projectRoot, runDirectory, runId } = handover.run.state;
  const ref = getRestorePointRef(runId);
  const resumed = `${ ref }/resume_2026-11-30T22-00-02Z`;

  workAsTheRun(handover);

  const end = readSnapshot(handover);

  undo(handover, FIRST_UNDO);

  const marker = refuseRefs(t, projectRoot, '^[0-9a-f]+ [0-9a-f]*[1-9a-f][0-9a-f]* [^ ]*/end/');

  assert.throws(() => undo(handover, SECOND_UNDO), /update-ref/u);

  const stopped = [
    read(projectRoot, ['for-each-ref', `${ ref }/end/`]),
    read(projectRoot, ['rev-parse', `${ ref }/previous-end/working-tree^{tree}`]),
  ];

  rmSync(marker);
  runGit(['checkout', '--quiet', '-b', 'feat/after-stop'], projectRoot);

  const after = read(projectRoot, ['rev-parse', 'HEAD']);
  const outcome = undo(handover, THIRD_UNDO);

  assert.deepEqual(
    [
      stopped,
      outcome.kind === 'undone' ? outcome.resumed : outcome.reason,
      read(projectRoot, ['rev-parse', `${ resumed }/heads/feat/after-stop`]),
      readSnapshot(handover),
      read(projectRoot, ['rev-parse', `${ ref }/end/working-tree^{tree}`]),
      read(projectRoot, ['for-each-ref', `${ ref }/next/`, `${ ref }/previous-end/`]),
      existsSync(join(runDirectory, 'refs_next.json')),
    ],
    [['', end.stamp], resumed, after, end, before.stamp, '', false],
  );
});

test('finishes an undo that stopped after it moved its refs, before the rename', (t) => {
  const handover = makeHandover(t);
  const { runDirectory } = handover.run.state;
  const endPath = join(runDirectory, 'refs_end.json');

  workAsTheRun(handover);

  const end = readSnapshot(handover);

  undo(handover, FIRST_UNDO);

  const replaced = readEndPoint(endPath);

  undo(handover, SECOND_UNDO);

  const moved = readFileSync(endPath, 'utf8');

  assert.ok(replaced !== undefined);
  // The second undo as it stands between its move to end/ and its rename,
  // once git pruned the replaced point, which no ref keeps any more.
  writeFileSync(join(runDirectory, 'refs_next.json'), moved);
  writeEndPoint(endPath, {
    ...replaced,
    point: { ...replaced.point, index: PRUNED, workingTree: PRUNED },
  });

  const outcome = undo(handover, THIRD_UNDO);

  assert.deepEqual(
    [
      outcome.kind === 'undone' ? outcome.to : outcome.reason,
      readSnapshot(handover),
      readFileSync(endPath, 'utf8'),
      existsSync(join(runDirectory, 'refs_next.json')),
    ],
    ['end', end, moved, false],
  );
});

test('undoes a run in its linked worktree and leaves the main checkout as it is', (t) => {
  const run = makeAfkRun(t, {
    files: FILES,
    worktreeBranch: 'feat/afk-work',
    state: { endedAt: new Date().toISOString(), endReason: 'off' },
  });
  const { projectRoot, workRoot, state } = run;

  addRunToIndex(run.dataDir, { runDirectory: state.runDirectory, runId: state.runId, workRoot });
  writeRestorePoint(
    state.runDirectory,
    recordRestorePoint(workRoot, getRestorePointRef(state.runId)),
  );

  const handover = read(workRoot, ['rev-parse', 'HEAD']);

  writeFileSync(join(workRoot, 'tracked.md'), 'run\n');
  runGit(['commit', '--quiet', '--all', '--message', 'work'], workRoot);
  writeFileSync(join(projectRoot, 'tracked.md'), 'main checkout\n');

  const main = [read(projectRoot, ['rev-parse', 'HEAD']), getTreeStamp(projectRoot)];
  const outcome = undoRun({
    dataDir: run.dataDir,
    sessionId: ASKING_SESSION,
    projectRoot: workRoot,
    runDirectory: state.runDirectory,
    time: FIRST_UNDO,
  });

  assert.deepEqual(
    [
      outcome.kind,
      read(workRoot, ['rev-parse', 'HEAD']),
      readFileSync(join(workRoot, 'tracked.md'), 'utf8'),
      [read(projectRoot, ['rev-parse', 'HEAD']), getTreeStamp(projectRoot)],
      readFileSync(join(projectRoot, 'tracked.md'), 'utf8'),
    ],
    ['undone', handover, 'handover\n', main, 'main checkout\n'],
  );
});

test('brings a moved branch back at the next undo, for its work tree to check out', (t) => {
  const other = join(realpathSync(makeTempDir(t)), 'other');
  const handover = makeHandover(t, true, (root) => {
    runGit(['worktree', 'add', '--quiet', '-b', 'feat/landing', other], root);
  });

  writeFileSync(join(other, 'tracked.md'), 'run\n');
  runGit(['commit', '--quiet', '--all', '--message', 'work'], other);

  const tip = read(other, ['rev-parse', 'HEAD']);
  const first = undo(handover, FIRST_UNDO);
  const second = undo(handover, SECOND_UNDO);

  runGit(['checkout', '--quiet', 'feat/landing'], other);

  assert.ok(first.kind === 'undone' && second.kind === 'undone');
  assert.deepEqual(
    [
      first.detached,
      second.detached,
      read(other, ['rev-parse', '--abbrev-ref', 'HEAD']),
      read(other, ['rev-parse', 'HEAD']),
      runGit(['status', '--porcelain'], other),
    ],
    [[{ path: other, branch: 'feat/landing' }], [], 'feat/landing', tip, ''],
  );
});

// A tag release at the handover.
function tagRelease(root: string): void {
  runGit(['tag', 'release'], root);
}

// The run deletes the tag release and makes release/v2, so that a ref of one
// state is a directory of the other's.
function moveRelease(handover: Handover): void {
  runGit(['tag', '--delete', 'release'], handover.run.projectRoot);
  runGit(['tag', 'release/v2'], handover.run.projectRoot);
}

// A repository at the handover of an ended run of SESSION_ID, or an active
// one: a staged change, an untracked file, an ignored file, a tag, a file
// outside the project, what prepare adds in the project root, and the
// restore point recorded with its refs.json.
function makeHandover(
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
function workAsTheRun(handover: Handover): void {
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

function readText(path: string): string {
  return readFileSync(path, 'utf8');
}

// Makes vendor/, a repository of its own with one commit, in the directory.
function nestVendor(directory: string): void {
  const vendor = join(directory, 'vendor');

  mkdirSync(vendor);
  writeFileSync(join(vendor, 'lib.c'), 'nested\n');
  runGit(['init', '--quiet'], vendor);
  runGit(['add', 'lib.c'], vendor);
  runGit([...NESTED_IDENTITY, 'commit', '--quiet', '--message', 'nested'], vendor);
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
  const marker = refuseRefs(t, handover.run.projectRoot, '/end/');

  workAsTheRun(handover);
  assert.throws(() => undo(handover, FIRST_UNDO), /update-ref/u);
  rmSync(marker);
}

// Makes a reference-transaction hook of the repository refuse every ref
// transaction with a line "<old> <new> <ref>" that the extended pattern
// matches, while the marker file it returns exists.
function refuseRefs(t: TestContext, root: string, pattern: string): string {
  const hooks = makeTempDir(t);
  const marker = join(hooks, 'refuse');

  writeFileSync(join(hooks, 'reference-transaction'), '#!/bin/sh\n'
    + `[ "$1" = prepared ] && [ -e "${ marker }" ] && grep -Eq '${ pattern }' && exit 1\n`
    + 'exit 0\n', { mode: 0o755 });
  writeFileSync(marker, '');
  runGit(['config', 'core.hooksPath', hooks], root);

  return marker;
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
