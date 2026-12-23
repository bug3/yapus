import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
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
  readEndPoint,
  writeEndPoint,
} from '../../../../../../../hooks/claude/autonomia/afk/undo/read-end-point.ts';
import { undoRun } from '../../../../../../../hooks/claude/autonomia/afk/undo/undo-run.ts';
import { makeTempDir } from '../../../../../../helpers/make-temp-dir.ts';
import { runGit } from '../../../../../../helpers/run-git.ts';
import { makeAfkRun } from '../../../../shared/afk/helpers/make-afk-run.ts';
import {
  ASKING_SESSION, backUp, FILES, FIRST_UNDO, makeHandover, moveRelease, NESTED_IDENTITY, PRUNED,
  read, readSnapshot, refuseRefs, SECOND_UNDO, tagRelease, THIRD_UNDO, undo, workAsTheRun,
} from './make-handover.ts';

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
