import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs, {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { dirname, join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { execWithInput } from '../../../../../../hooks/shared/spawn/spawn-with-input.ts';
import { isRecord } from '../../../../../../hooks/shared/is-record.ts';
import { admitLaunch } from '../../../../../../hooks/claude/shared/gates/launch/admit-launch.ts';
import type { Launch } from '../../../../../../hooks/claude/shared/gates/launch/parse-launch.ts';
import {
  type RunStart,
  STATE_TREE,
  startRun,
} from '../../../../../../hooks/claude/autonomia/afk/command/start-run.ts';
import {
  restoreLaunchLimit,
} from '../../../../../../hooks/claude/autonomia/afk/command/words/record-launch-limit.ts';
import {
  getActiveMarkerPath,
} from '../../../../../../hooks/claude/shared/afk/state/get-run-state-path.ts';
import {
  readRunIndex,
} from '../../../../../../hooks/claude/shared/afk/run-index/read-run-index.ts';
import {
  getTreeStamp,
} from '../../../../../../hooks/shared/afk/restore/get-tree-stamp.ts';
import {
  readRunState,
} from '../../../../../../hooks/claude/shared/afk/state/read-run-state.ts';
import {
  writeRunState,
} from '../../../../../../hooks/claude/autonomia/afk/state/write-run-state.ts';
import { undoRun } from '../../../../../../hooks/claude/autonomia/afk/undo/undo-run.ts';
import {
  findRunDirectory,
} from '../../../../../../hooks/claude/autonomia/afk/command/words/find-run-directory.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';
import { makeTempFiles } from '../../../../../helpers/make-temp-repo.ts';
import { getGitEnv, runGit } from '../../../../../helpers/run-git.ts';

const SESSION_ID = 's1';
const STARTED_AT = '2026-11-30T11:23:04.539Z';
const RUN_DIRECTORY = '.yapus/afk/claude/2026-11/s1/30T11-23-04Z';
const BILLING = { authMethod: 'claude.ai', apiProvider: 'firstParty' };
const LAUNCHES_BEFORE = 141;
const LONG_TAGS = 2700;
// Waits for its first argument to exist, then 300 ms on removes its second
// and then its third.
const END_UNDER_LOCK = 'const fs = require("node:fs"); const [state, marker, lock] = '
  + 'process.argv.slice(1); const wait = setInterval(() => { if (fs.existsSync(state)) { '
  + 'clearInterval(wait); setTimeout(() => { fs.rmSync(marker); fs.rmSync(lock); }, 300); } '
  + '}, 10);';
const STAMP_REF = `refs/yapus/afk/2026-11-30T11-23-04Z/${ STATE_TREE }`;
const RUN_REFUSAL = "the run's launch limit is used up; "
  + 'go on in this session without new subagents';

test('writes the run state with the deadline the hours give', (t) => {
  const start = makeStart(t, { hours: 3, nestedSessions: false, text: 'finish it' });

  startRun(start);

  assert.deepEqual(readRunState(start.dataDir, SESSION_ID), {
    kind: 'run',
    state: {
      runDirectory: join(start.projectRoot, RUN_DIRECTORY),
      projectRoot: start.projectRoot,
      workRoot: start.projectRoot,
      pluginDataDir: start.pluginDataDir,
      recordDirectory: start.recordDirectory,
      runId: '2026-11-30T11-23-04Z',
      startedAt: STARTED_AT,
      deadline: '2026-11-30T14:23:04.539Z',
      plan: '2026-11/the-plan',
      planSource: 'prompt-log',
      text: 'finish it',
      billing: BILLING,
      nestedSessions: false,
      apiSteps: 0,
      launchesBefore: 0,
      unchangedStops: 0,
      endedAt: undefined,
      endReason: undefined,
    },
  });
});

test('writes the 2 API steps of the start into the run state', (t) => {
  const start = makeStart(t, { apiSteps: 2 });

  startRun(start);

  const read = readRunState(start.dataDir, SESSION_ID);

  assert.ok(read.kind === 'run');
  assert.equal(read.state.apiSteps, 2);
});

test('sets the deadline 15 minutes after the start for a quarter hour', (t) => {
  const started = startRun(makeStart(t, { hours: 0.25 }));

  assert.ok(started.kind === 'started');
  assert.equal(started.state.deadline, '2026-11-30T11:38:04.539Z');
});

test('writes the ignore file, refs.json, the launch limit and the active marker', (t) => {
  const start = makeStart(t);

  startRun(start);

  assert.deepEqual(
    [
      readFileSync(join(start.projectRoot, '.yapus', 'afk', '.gitignore'), 'utf8'),
      existsSync(join(start.projectRoot, RUN_DIRECTORY, 'refs.json')),
      readFileSync(
        join(start.dataDir, 'sessions', SESSION_ID, 'orchestra', 'launch-limit'),
        'utf8',
      ),
      readFileSync(getActiveMarkerPath(start.pluginDataDir), 'utf8'),
    ],
    ['*\n', true, '200\n', `${ start.dataDir }\n`],
  );
});

test('sets the launch limit 200 above the launches the session made before the run', (t) => {
  const start = makeStart(t);

  writeLaunches(start.dataDir, LAUNCHES_BEFORE);
  writeLimit(join(start.dataDir, 'sessions', SESSION_ID, 'orchestra', 'launch-limit'), '150\n');

  const started = startRun(start);

  assert.ok(started.kind === 'started');
  assert.deepEqual(
    [readLimitFile(start.dataDir), started.state.launchesBefore],
    ['341\n', LAUNCHES_BEFORE],
  );
});

test('leaves a session limit higher than the run\'s as it is', (t) => {
  const start = makeStart(t);

  writeLaunches(start.dataDir, LAUNCHES_BEFORE);
  writeLimit(join(start.dataDir, 'sessions', SESSION_ID, 'orchestra', 'launch-limit'), '500\n');

  startRun(start);

  assert.equal(readLimitFile(start.dataDir), '500\n');
});

test('writes no session limit under a higher limit of every session', (t) => {
  const start = makeStart(t);

  writeLaunches(start.dataDir, LAUNCHES_BEFORE);
  writeLimit(join(start.dataDir, 'global', 'orchestra', 'launch-limit'), '500\n');

  startRun(start);

  assert.equal(
    existsSync(join(start.dataDir, 'sessions', SESSION_ID, 'orchestra', 'launch-limit')),
    false,
  );
});

test('lets the end of the run keep a session limit the person set during it', (t) => {
  const start = makeStart(t);

  writeLaunches(start.dataDir, LAUNCHES_BEFORE);
  writeLimit(join(start.dataDir, 'sessions', SESSION_ID, 'orchestra', 'launch-limit'), '150\n');
  startRun(start);
  writeLimit(join(start.dataDir, 'sessions', SESSION_ID, 'orchestra', 'launch-limit'), '500\n');
  restoreLaunchLimit(start.dataDir, SESSION_ID, 40);

  assert.equal(readLimitFile(start.dataDir), '500\n');
});

test('lets the end of the run raise the limit it set when no one changed it', (t) => {
  const start = makeStart(t);

  writeLaunches(start.dataDir, LAUNCHES_BEFORE);
  writeLimit(join(start.dataDir, 'sessions', SESSION_ID, 'orchestra', 'launch-limit'), '150\n');
  startRun(start);
  restoreLaunchLimit(start.dataDir, SESSION_ID, 40);

  assert.equal(readLimitFile(start.dataDir), '190\n');
});

test('lets the end of the run keep a session limit the person wrote under a higher one', (t) => {
  const start = makeStart(t);

  writeLaunches(start.dataDir, LAUNCHES_BEFORE);
  writeLimit(join(start.dataDir, 'global', 'orchestra', 'launch-limit'), '500\n');
  startRun(start);
  writeLimit(join(start.dataDir, 'sessions', SESSION_ID, 'orchestra', 'launch-limit'), '600\n');
  restoreLaunchLimit(start.dataDir, SESSION_ID, 40);

  assert.equal(readLimitFile(start.dataDir), '600\n');
});

test('admits 200 launches in the run and refuses the next with the run\'s refusal', (t) => {
  const start = makeStart(t);

  writeLaunches(start.dataDir, LAUNCHES_BEFORE);
  startRun(start);

  const refusals = Array.from(
    { length: 201 },
    () => admitLaunch(start.dataDir, makeLaunch()),
  );

  assert.deepEqual(
    [refusals.slice(0, 200).every((refusal) => refusal === undefined), refusals[200]],
    [true, RUN_REFUSAL],
  );
});

test('adds the run to the machine\'s run index under its real path', (t) => {
  const start = makeStart(t);

  startRun(start);

  assert.deepEqual(readRunIndex(start.dataDir), [{
    runDirectory: realpathSync(join(start.projectRoot, RUN_DIRECTORY)),
    runId: '2026-11-30T11-23-04Z',
  }]);
});

test('names the work root in the run index when it differs from the project root', (t) => {
  const projectStart = makeStart(t);
  const workRoot = addWorktree(t, projectStart.projectRoot);
  const start = { ...projectStart, workRoot };

  startRun(start);

  assert.deepEqual(readRunIndex(start.dataDir), [{
    runDirectory: realpathSync(join(start.projectRoot, RUN_DIRECTORY)),
    runId: '2026-11-30T11-23-04Z',
    workRoot,
  }]);
});

test('records the restore point under the run id and leaves the run out of it', (t) => {
  const start = makeStart(t);
  const started = startRun(start);
  const workingTree = runGit(
    ['ls-tree', '-r', '--name-only', 'refs/yapus/afk/2026-11-30T11-23-04Z/working-tree'],
    start.projectRoot,
  );

  assert.equal(started.kind, 'started');
  assert.equal(workingTree, 'tracked.txt\nuntracked.txt\n');
});

test('records the restore point of a linked worktree, the run under the project', (t) => {
  const projectStart = makeStart(t);
  const workRoot = addWorktree(t, projectStart.projectRoot);
  const start = { ...projectStart, workRoot };

  writeFileSync(join(workRoot, 'worktree-only.txt'), 'new\n');

  const started = startRun(start);
  const refsPath = join(start.projectRoot, RUN_DIRECTORY, 'refs.json');
  const refs: unknown = JSON.parse(readFileSync(refsPath, 'utf8'));
  const workingTree = runGit(
    ['ls-tree', '-r', '--name-only', 'refs/yapus/afk/2026-11-30T11-23-04Z/working-tree'],
    start.projectRoot,
  );

  assert.ok(started.kind === 'started');
  assert.deepEqual(
    [isRecord(refs) ? refs.branch : undefined, started.state.workRoot, workingTree],
    ['refs/heads/side', workRoot, 'tracked.txt\nworktree-only.txt\n'],
  );
  assert.equal(existsSync(join(workRoot, '.yapus')), false);
});

test('records the project root\'s tree stamp under the point when the roots differ', (t) => {
  const projectStart = makeStart(t);
  const workRoot = addWorktree(t, projectStart.projectRoot);

  writeFileSync(join(projectStart.projectRoot, 'tracked.txt'), 'before the run\n');

  const stamp = getTreeStamp(projectStart.projectRoot);
  const started = startRun({ ...projectStart, workRoot });

  assert.equal(started.kind, 'started');
  assert.equal(runGit(['rev-parse', STAMP_REF], projectStart.projectRoot).trim(), stamp);
});

test('records no tree stamp of the project root when the roots are equal', (t) => {
  const start = makeStart(t);

  startRun(start);

  assert.equal(runGit(['for-each-ref', STAMP_REF], start.projectRoot), '');
});

test('undoes a run whose point holds the project root\'s tree stamp', (t) => {
  const projectStart = makeStart(t);
  const workRoot = addWorktree(t, projectStart.projectRoot);
  const started = startRun({ ...projectStart, workRoot });

  assert.ok(started.kind === 'started');
  writeRunState(projectStart.dataDir, SESSION_ID, {
    ...started.state,
    endedAt: STARTED_AT,
    endReason: 'off',
  });
  writeFileSync(join(workRoot, 'tracked.txt'), 'run\n');

  const outcome = undoRun({
    dataDir: projectStart.dataDir,
    sessionId: SESSION_ID,
    projectRoot: workRoot,
    runDirectory: started.state.runDirectory,
    time: '2026-11-30T12:00:00.000Z',
  });

  assert.deepEqual(
    [outcome.kind, readFileSync(join(workRoot, 'tracked.txt'), 'utf8')],
    ['undone', 'start\n'],
  );
});

test('keeps an ignore file the person changed', (t) => {
  const start = makeStart(t);
  const ignoreFile = join(start.projectRoot, '.yapus', 'afk', '.gitignore');

  startRun(start);
  writeFileSync(ignoreFile, '*\n!keep\n');
  startRun({ ...start, startedAt: '2026-11-30T12:00:00.000Z' });

  assert.equal(readFileSync(ignoreFile, 'utf8'), '*\n!keep\n');
});

test('starts nothing and keeps only the ignore file when the point cannot be recorded', (t) => {
  const start = makeStart(t);

  runGit(['switch', '--quiet', '--create', 'side'], start.projectRoot);
  writeFileSync(join(start.projectRoot, 'tracked.txt'), 'side\n');
  runGit(['commit', '--quiet', '--all', '--message', 'side'], start.projectRoot);
  runGit(['switch', '--quiet', '-'], start.projectRoot);
  writeFileSync(join(start.projectRoot, 'tracked.txt'), 'main\n');
  runGit(['commit', '--quiet', '--all', '--message', 'main'], start.projectRoot);
  assert.throws(() => runGit(['merge', '--quiet', 'side'], start.projectRoot));

  const started = startRun(start);

  assert.ok(started.kind === 'failure');
  assert.match(
    started.detail,
    /^cannot record the restore point: git write-tree in .+; the run did not start$/u,
  );
  assert.deepEqual(
    [
      existsSync(join(start.projectRoot, RUN_DIRECTORY)),
      readRunState(start.dataDir, SESSION_ID),
      existsSync(getActiveMarkerPath(start.pluginDataDir)),
      existsSync(join(start.dataDir, 'sessions', SESSION_ID, 'orchestra', 'launch-limit')),
      readFileSync(join(start.projectRoot, '.yapus', 'afk', '.gitignore'), 'utf8'),
    ],
    [false, { kind: 'absent' }, false, false, '*\n'],
  );
});

test('refuses a second start in the same second and keeps the ended first run', (t) => {
  const start = makeStart(t);
  const first = startRun(start);

  assert.ok(first.kind === 'started');

  const { runDirectory } = first.state;
  const ended = { ...first.state, endedAt: STARTED_AT, endReason: 'off' as const };

  writeFileSync(join(runDirectory, 'return.md'), 'report\n');
  writeFileSync(join(runDirectory, 'record.jsonl'), '{}\n');
  mkdirSync(join(runDirectory, 'backups'));
  writeFileSync(join(runDirectory, 'backups', 'copy.txt'), 'copy\n');
  mkdirSync(join(runDirectory, 'judge'));
  writeFileSync(join(runDirectory, 'judge', 'slice.diff'), 'diff\n');
  writeRunState(start.dataDir, SESSION_ID, ended);

  const refsFile = readFileSync(join(runDirectory, 'refs.json'), 'utf8');
  const refs = runGit(['for-each-ref', 'refs/yapus/'], start.projectRoot);
  const second = startRun(start);

  assert.deepEqual(second, {
    kind: 'failure',
    detail: `the run directory ${ join(start.projectRoot, RUN_DIRECTORY) } stands already; `
      + 'the run did not start; type /afk again',
  });
  assert.deepEqual(
    [
      readFileSync(join(runDirectory, 'refs.json'), 'utf8'),
      readFileSync(join(runDirectory, 'return.md'), 'utf8'),
      readFileSync(join(runDirectory, 'record.jsonl'), 'utf8'),
      readFileSync(join(runDirectory, 'backups', 'copy.txt'), 'utf8'),
      readFileSync(join(runDirectory, 'judge', 'slice.diff'), 'utf8'),
      runGit(['for-each-ref', 'refs/yapus/'], start.projectRoot),
      readRunState(start.dataDir, SESSION_ID),
      readRunIndex(start.dataDir).length,
    ],
    [refsFile, 'report\n', '{}\n', 'copy\n', 'diff\n', refs, { kind: 'run', state: ended }, 1],
  );
});

test('keeps a directory that stands at the run directory when the point would fail', (t) => {
  const start = makeStart(t);
  const kept = join(start.projectRoot, RUN_DIRECTORY, 'kept.txt');

  mkdirSync(dirname(kept), { recursive: true });
  writeFileSync(kept, 'kept\n');
  runGit(['switch', '--quiet', '--create', 'side'], start.projectRoot);
  writeFileSync(join(start.projectRoot, 'tracked.txt'), 'side\n');
  runGit(['commit', '--quiet', '--all', '--message', 'side'], start.projectRoot);
  runGit(['switch', '--quiet', '-'], start.projectRoot);
  writeFileSync(join(start.projectRoot, 'tracked.txt'), 'main\n');
  runGit(['commit', '--quiet', '--all', '--message', 'main'], start.projectRoot);
  assert.throws(() => runGit(['merge', '--quiet', 'side'], start.projectRoot));

  assert.deepEqual(startRun(start), {
    kind: 'failure',
    detail: `the run directory ${ join(start.projectRoot, RUN_DIRECTORY) } stands already; `
      + 'the run did not start; type /afk again',
  });
  assert.equal(readFileSync(kept, 'utf8'), 'kept\n');
});

test('keeps the refs of another session\'s run when a start in another repository fails', (t) => {
  const file = join(makeTempDir(t), 'file');
  const other = makeStart(t, { sessionId: 'other' });
  const workRoot = makeStart(t).projectRoot;

  writeFileSync(file, '');
  assert.equal(startRun(other).kind, 'started');

  const refs = runGit(['for-each-ref', 'refs/yapus/'], other.projectRoot);
  const failed = startRun({
    ...other,
    sessionId: SESSION_ID,
    workRoot,
    pluginDataDir: join(file, 'autonomia-inline'),
  });

  assert.equal(failed.kind, 'failure');
  assert.deepEqual(
    [
      runGit(['for-each-ref', 'refs/yapus/'], other.projectRoot),
      runGit(['for-each-ref', 'refs/yapus/'], workRoot),
    ],
    [refs, ''],
  );
});

test('keeps the state-tree ref of another session\'s run when a start\'s marker fails', (t) => {
  const file = join(makeTempDir(t), 'file');
  const start = makeStart(t, { pluginDataDir: join(file, 'autonomia-inline') });
  const other = startRun({
    ...start,
    sessionId: 'other',
    pluginDataDir: makeTempDir(t),
    workRoot: makeStart(t).projectRoot,
  });

  writeFileSync(file, '');
  assert.equal(other.kind, 'started');

  const refs = runGit(['for-each-ref', 'refs/yapus/'], start.projectRoot);

  assert.equal(startRun(start).kind, 'failure');
  assert.equal(runGit(['for-each-ref', 'refs/yapus/'], start.projectRoot), refs);
});

test('creates an absent plugin data directory and writes the marker in it', (t) => {
  const pluginDataDir = join(makeTempDir(t), 'absent', 'autonomia-inline');
  const start = makeStart(t, { pluginDataDir });

  assert.equal(startRun(start).kind, 'started');
  assert.equal(existsSync(getActiveMarkerPath(start.pluginDataDir)), true);
});

test('removes the run state, puts the limit back and fails when the marker fails', (t) => {
  const file = join(makeTempDir(t), 'file');

  writeFileSync(file, '');

  const start = makeStart(t, { pluginDataDir: join(file, 'autonomia-inline') });
  const limit = join(start.dataDir, 'sessions', SESSION_ID, 'orchestra', 'launch-limit');

  writeLimit(limit, '30\n');

  const started = startRun(start);

  assert.ok(started.kind === 'failure');
  assert.equal(
    started.detail.replace(/: ENOTDIR: [^;]+;/u, ': ENOTDIR;'),
    'cannot write the marker that a run is active: ENOTDIR; the run did not start; make '
      + `${ start.pluginDataDir } a writable directory, then type /afk again`,
  );
  assert.deepEqual(
    [
      readRunState(start.dataDir, SESSION_ID),
      existsSync(getActiveMarkerPath(start.pluginDataDir)),
      readFileSync(limit, 'utf8'),
      readdirSync(join(start.dataDir, 'sessions', SESSION_ID, 'orchestra')),
    ],
    [{ kind: 'absent' }, false, '30\n', ['launch-limit']],
  );
});

test('takes back the index entry, run directory and refs of a start whose marker fails', (t) => {
  const file = join(makeTempDir(t), 'file');

  writeFileSync(file, '');

  const start = makeStart(t, { pluginDataDir: join(file, 'autonomia-inline') });
  const started = startRun(start);

  assert.ok(started.kind === 'failure');
  assert.deepEqual(
    [
      readRunIndex(start.dataDir),
      existsSync(join(start.projectRoot, RUN_DIRECTORY)),
      runGit(['for-each-ref', 'refs/yapus/'], start.projectRoot),
    ],
    [[], false, ''],
  );
});

test('takes back the state-tree ref of a failed start in another work root', (t) => {
  const file = join(makeTempDir(t), 'file');

  writeFileSync(file, '');

  const base = makeStart(t, { pluginDataDir: join(file, 'autonomia-inline') });
  const start = { ...base, workRoot: addWorktree(t, base.projectRoot) };

  assert.equal(startRun(start).kind, 'failure');
  assert.equal(runGit(['for-each-ref', 'refs/yapus/'], start.projectRoot), '');
});

test('leaves an earlier run as the one undo takes after a start whose marker fails', (t) => {
  const earlier = makeStart(t);
  const first = startRun(earlier);
  const file = join(makeTempDir(t), 'file');

  writeFileSync(file, '');
  assert.ok(first.kind === 'started');
  writeRunState(earlier.dataDir, SESSION_ID, {
    ...first.state,
    endedAt: '2026-11-30T11:30:00.000Z',
    endReason: 'off',
  });

  const failed = startRun({
    ...earlier,
    pluginDataDir: join(file, 'autonomia-inline'),
    startedAt: '2026-11-30T12:00:00.000Z',
  });

  assert.equal(failed.kind, 'failure');
  assert.deepEqual(
    findRunDirectory(earlier.dataDir, earlier.projectRoot, undefined),
    { kind: 'found', runDirectory: first.state.runDirectory, name: 's1/30T11-23-04Z' },
  );
});

test('keeps the marker of another run that names its state directory', (t) => {
  const start = makeStart(t);
  const marker = getActiveMarkerPath(start.pluginDataDir);

  mkdirSync(dirname(marker), { recursive: true });
  writeFileSync(marker, `${ start.dataDir }\n`);

  assert.equal(startRun(start).kind, 'started');
  assert.equal(readFileSync(marker, 'utf8'), `${ start.dataDir }\n`);
});

test('takes the marker\'s lock before it keeps a marker that names its directory', async (t) => {
  const start = makeStart(t);
  const marker = getActiveMarkerPath(start.pluginDataDir);
  const lock = `${ marker }.lock`;
  const state = join(start.dataDir, 'sessions', SESSION_ID, 'autonomia', 'afk.json');

  mkdirSync(dirname(marker), { recursive: true });
  writeFileSync(marker, `${ start.dataDir }\n`);
  writeFileSync(lock, '');

  // An end of another run that holds the lock: once the start has written its
  // run state, it removes the marker and then lets go of the lock.
  const end = spawn(process.execPath, ['-e', END_UNDER_LOCK, state, marker, lock], {
    stdio: 'ignore',
  });
  const exited = once(end, 'exit');
  const started = startRun(start);

  await exited;

  assert.equal(started.kind, 'started');
  assert.equal(readFileSync(marker, 'utf8'), `${ start.dataDir }\n`);
});

test('keeps a marker that names its state directory without a line break', (t) => {
  const start = makeStart(t);
  const marker = getActiveMarkerPath(start.pluginDataDir);

  mkdirSync(dirname(marker), { recursive: true });
  writeFileSync(marker, start.dataDir);

  assert.equal(startRun(start).kind, 'started');
  assert.equal(readFileSync(marker, 'utf8'), start.dataDir);
});

test('starts nothing and keeps a marker that names another state directory', (t) => {
  const start = makeStart(t);
  const marker = getActiveMarkerPath(start.pluginDataDir);
  const other = `${ makeTempDir(t) }\n`;

  mkdirSync(dirname(marker), { recursive: true });
  writeFileSync(marker, other);

  const started = startRun(start);

  assert.ok(started.kind === 'failure');
  assert.equal(
    started.detail,
    `the marker that a run is active, ${ marker }, does not name the state directory `
      + `${ start.dataDir }; the run did not start; type /afk again, which takes the directory `
      + 'the marker names, or remove the marker when no /afk run is active on this machine',
  );
  assert.deepEqual(
    [
      readFileSync(marker, 'utf8'),
      readRunState(start.dataDir, SESSION_ID),
      readRunIndex(start.dataDir),
      existsSync(join(start.projectRoot, RUN_DIRECTORY)),
    ],
    [other, { kind: 'absent' }, [], false],
  );
});

// EPERM is what Linux gives on FAT and exFAT, ENOTSUP what macOS gives.
for (const code of ['EPERM', 'ENOTSUP']) {
  test(`writes the marker where a link fails with ${ code }, as without hard links`, (t) => {
    const start = makeStart(t);

    failLinks(t, code);

    assert.equal(startRun(start).kind, 'started');
    assert.deepEqual(
      [
        readFileSync(getActiveMarkerPath(start.pluginDataDir), 'utf8'),
        readdirSync(start.pluginDataDir),
      ],
      [`${ start.dataDir }\n`, ['afk-active']],
    );
  });
}

// A hook of another session reads the marker with no lock, so after each file
// call of a start the marker is either absent or whole, and a start killed at
// any point leaves no empty marker.
test('lets no reader see the marker unwritten where a link fails', (t) => {
  const start = makeStart(t);
  const marker = getActiveMarkerPath(start.pluginDataDir);
  const seen = new Set<string>();
  const { closeSync: close, openSync: open, renameSync: rename, writeFileSync: write } = fs;
  let isReading = false;
  const read = (): void => {
    if (!isReading && existsSync(marker)) {
      isReading = true;
      seen.add(readFileSync(marker, 'utf8'));
      isReading = false;
    }
  };

  failLinks(t, 'EPERM');
  t.mock.method(fs, 'openSync', (...args: Parameters<typeof open>) => {
    const descriptor = open(...args);

    read();

    return descriptor;
  });
  t.mock.method(fs, 'writeFileSync', (...args: Parameters<typeof write>) => {
    write(...args);
    read();
  });
  t.mock.method(fs, 'closeSync', (...args: Parameters<typeof close>) => {
    close(...args);
    read();
  });
  t.mock.method(fs, 'renameSync', (...args: Parameters<typeof rename>) => {
    rename(...args);
    read();
  });
  syncBuiltinESMExports();

  assert.equal(startRun(start).kind, 'started');
  assert.deepEqual([...seen], [`${ start.dataDir }\n`]);
});

test('starts nothing and keeps another directory\'s marker where a link fails', (t) => {
  const start = makeStart(t);
  const marker = getActiveMarkerPath(start.pluginDataDir);
  const other = `${ makeTempDir(t) }\n`;

  mkdirSync(dirname(marker), { recursive: true });
  writeFileSync(marker, other);
  failLinks(t, 'EPERM');

  assert.equal(startRun(start).kind, 'failure');
  assert.equal(readFileSync(marker, 'utf8'), other);
});

test('leaves no marker and no file beside it where the marker\'s text fails to write', (t) => {
  const start = makeStart(t);
  const staging = `${ getActiveMarkerPath(start.pluginDataDir) }.${ String(process.pid) }.new`;
  const write = fs.writeFileSync;

  // A network share can report a deferred write error after the text is written.
  t.mock.method(fs, 'writeFileSync', (...args: Parameters<typeof write>) => {
    write(...args);

    if (args[0] === staging) {
      throw Object.assign(new Error('EIO: i/o error, close'), { code: 'EIO' });
    }
  });
  syncBuiltinESMExports();
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });

  const started = startRun(start);

  assert.ok(started.kind === 'failure');
  assert.match(started.detail, /^cannot write the marker that a run is active: EIO: /u);
  assert.deepEqual(readdirSync(start.pluginDataDir), []);
});

test('leaves no marker and no file beside it where a link and the rename fail', (t) => {
  const start = makeStart(t);
  const marker = getActiveMarkerPath(start.pluginDataDir);
  const rename = fs.renameSync;

  failLinks(t, 'EPERM');
  t.mock.method(fs, 'renameSync', (...args: Parameters<typeof rename>) => {
    if (args[1] === marker) {
      throw Object.assign(new Error('EIO: i/o error, rename'), { code: 'EIO' });
    }

    rename(...args);
  });
  syncBuiltinESMExports();

  const started = startRun(start);

  assert.ok(started.kind === 'failure');
  assert.match(started.detail, /^cannot write the marker that a run is active: EIO: /u);
  assert.deepEqual(readdirSync(start.pluginDataDir), []);
});

test('keeps a link that stands at the marker where a link fails', (t) => {
  const start = makeStart(t);
  const marker = getActiveMarkerPath(start.pluginDataDir);
  const target = join(makeTempDir(t), 'absent');

  symlinkSync(target, marker);
  failLinks(t, 'EPERM');

  assert.equal(startRun(start).kind, 'failure');
  assert.deepEqual([fs.readlinkSync(marker), existsSync(target)], [target, false]);
});

// 2,700 tags whose names pass 400 bytes list more than the 1 MiB a child
// process gives its output by default.
test('takes back every ref of a restore point that lists past 1 MiB', (t) => {
  const file = join(makeTempDir(t), 'file');
  const start = makeStart(t, { pluginDataDir: join(file, 'autonomia-inline') });
  const head = runGit(['rev-parse', 'HEAD'], start.projectRoot).trim();
  const long = `${ 'a'.repeat(190) }/${ 'b'.repeat(190) }`;
  const tags = [...Array.from({ length: LONG_TAGS }).keys()]
    .map((n) => `create refs/tags/${ long }/t${ String(n) } ${ head }\n`);

  writeFileSync(file, '');
  runGitWithInput(['update-ref', '--stdin'], start.projectRoot, tags.join(''));

  assert.equal(startRun(start).kind, 'failure');
  assert.equal(runGit(['for-each-ref', 'refs/yapus/'], start.projectRoot), '');
});

test('refuses a start that a link at .yapus/afk leads out of the project', (t) => {
  const start = makeStart(t);
  const outside = makeTempDir(t);
  const afk = join(start.projectRoot, '.yapus', 'afk');

  mkdirSync(join(start.projectRoot, '.yapus'));
  symlinkSync(outside, afk);

  const started = startRun(start);

  assert.ok(started.kind === 'failure');
  assert.match(
    started.detail,
    /^\/.+\/\.yapus\/afk leads to \/.+, outside the project; make it a directory inside the project, then type \/afk again$/u,
  );
  assert.deepEqual(
    [
      readdirSync(outside),
      readRunState(start.dataDir, SESSION_ID),
      existsSync(getActiveMarkerPath(start.pluginDataDir)),
      existsSync(join(start.dataDir, 'sessions')),
    ],
    [[], { kind: 'absent' }, false, false],
  );
});

test('starts in a project root given through a link', (t) => {
  const start = makeStart(t);
  const link = join(makeTempDir(t), 'project');

  symlinkSync(start.projectRoot, link);

  assert.equal(startRun({ ...start, projectRoot: link }).kind, 'started');
});

test('leaves a link standing at the ignore file unfollowed', (t) => {
  const start = makeStart(t);
  const target = join(makeTempDir(t), 'written-through-link');

  mkdirSync(join(start.projectRoot, '.yapus', 'afk'), { recursive: true });
  symlinkSync(target, join(start.projectRoot, '.yapus', 'afk', '.gitignore'));

  assert.equal(startRun(start).kind, 'started');
  assert.equal(existsSync(target), false);
});

// A linked worktree of the project on a new branch side, in a temporary
// directory apart from it.
function addWorktree(t: TestContext, projectRoot: string): string {
  const worktree = join(makeTempDir(t), 'worktree');

  runGit(['worktree', 'add', '--quiet', '-b', 'side', worktree], projectRoot);

  return worktree;
}

// Makes every hard link of the test fail with code, as on a filesystem
// without hard links; the module bindings follow fs until the test ends.
function failLinks(t: TestContext, code: string): void {
  t.mock.method(fs, 'linkSync', () => {
    throw Object.assign(new Error(`${ code }: operation not permitted, link`), { code });
  });
  syncBuiltinESMExports();
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
}

// git with args in cwd, given input on stdin, in the tests' git environment.
function runGitWithInput(args: readonly string[], cwd: string, input: string): void {
  execWithInput('git', args, { cwd, input, env: getGitEnv(process.env), timeout: 10000 });
}

function writeLaunches(dataDir: string, count: number): void {
  mkdirSync(join(dataDir, 'launches'), { recursive: true });
  mkdirSync(join(dataDir, 'sessions', SESSION_ID, 'orchestra'), { recursive: true });
  writeFileSync(
    join(dataDir, 'sessions', SESSION_ID, 'orchestra', 'launches.log'),
    '+\n'.repeat(count),
  );
}

function writeLimit(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

function readLimitFile(dataDir: string): string {
  return readFileSync(join(dataDir, 'sessions', SESSION_ID, 'orchestra', 'launch-limit'), 'utf8');
}

function makeLaunch(): Launch {
  return {
    sessionId: SESSION_ID,
    caller: undefined,
    subagentType: 'orchestra:runner',
    description: '[standard] run the tests',
    toolUseId: undefined,
    promptId: undefined,
    model: undefined,
    effort: undefined,
  };
}

function makeStart(t: TestContext, values: Partial<RunStart> = {}): RunStart {
  const projectRoot = makeTempFiles(t, [{ path: 'tracked.txt', text: 'start\n' }]);

  runGit(['add', '--all'], projectRoot);
  runGit(['commit', '--quiet', '--message', 'start'], projectRoot);
  writeFileSync(join(projectRoot, 'untracked.txt'), 'new\n');

  return {
    pluginDataDir: makeTempDir(t),
    dataDir: makeTempDir(t),
    sessionId: SESSION_ID,
    projectRoot,
    workRoot: projectRoot,
    recordDirectory: join(makeTempDir(t), 'decisions'),
    startedAt: STARTED_AT,
    hours: 12,
    nestedSessions: true,
    apiSteps: 0,
    text: undefined,
    billing: BILLING,
    plan: { plan: '2026-11/the-plan', planSource: 'prompt-log' },
    ...values,
  };
}
