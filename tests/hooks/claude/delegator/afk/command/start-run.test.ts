import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import {
  type RunStart,
  startRun,
} from '../../../../../../hooks/claude/delegator/afk/command/start-run.ts';
import {
  getActiveMarkerPath,
} from '../../../../../../hooks/claude/delegator/afk/state/get-run-state-path.ts';
import {
  readRunIndex,
} from '../../../../../../hooks/claude/delegator/afk/run-index/read-run-index.ts';
import {
  readRunState,
} from '../../../../../../hooks/claude/delegator/afk/state/read-run-state.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';
import { makeTempFiles } from '../../../../../helpers/make-temp-repo.ts';
import { runGit } from '../../../../../helpers/run-git.ts';

const SESSION_ID = 's1';
const STARTED_AT = '2026-11-30T11:23:04.539Z';
const RUN_DIRECTORY = '.yapus/afk/2026-11/30T11-23-04Z_s1';
const BILLING = { authMethod: 'claude.ai', apiProvider: 'firstParty' };

test('writes the run state of I1 with the deadline the hours give', (t) => {
  const start = makeStart(t, { hours: 3, nestedSessions: false, text: 'finish it' });

  startRun(start);

  assert.deepEqual(readRunState(start.dataDir, SESSION_ID), {
    kind: 'run',
    state: {
      runDirectory: join(start.projectRoot, RUN_DIRECTORY),
      projectRoot: start.projectRoot,
      runId: '2026-11-30T11-23-04Z',
      startedAt: STARTED_AT,
      deadline: '2026-11-30T14:23:04.539Z',
      plan: '2026-11/the-plan',
      planSource: 'prompt-log',
      text: 'finish it',
      billing: BILLING,
      nestedSessions: false,
      launchLimit: 200,
      unchangedStops: 0,
      endedAt: undefined,
      endReason: undefined,
    },
  });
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
      readFileSync(join(start.dataDir, 'sessions', `${ SESSION_ID }.launch-limit`), 'utf8'),
      existsSync(getActiveMarkerPath(start.dataDir)),
    ],
    ['*\n', true, '200\n', true],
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
      existsSync(getActiveMarkerPath(start.dataDir)),
      existsSync(join(start.dataDir, 'sessions', `${ SESSION_ID }.launch-limit`)),
      readFileSync(join(start.projectRoot, '.yapus', 'afk', '.gitignore'), 'utf8'),
    ],
    [false, { kind: 'absent' }, false, false, '*\n'],
  );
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
      existsSync(getActiveMarkerPath(start.dataDir)),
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

function makeStart(t: TestContext, values: Partial<RunStart> = {}): RunStart {
  const projectRoot = makeTempFiles(t, [{ path: 'tracked.txt', text: 'start\n' }]);

  runGit(['add', '--all'], projectRoot);
  runGit(['commit', '--quiet', '--message', 'start'], projectRoot);
  writeFileSync(join(projectRoot, 'untracked.txt'), 'new\n');

  return {
    dataDir: makeTempDir(t),
    sessionId: SESSION_ID,
    projectRoot,
    startedAt: STARTED_AT,
    hours: 12,
    nestedSessions: true,
    text: undefined,
    billing: BILLING,
    plan: { plan: '2026-11/the-plan', planSource: 'prompt-log' },
    ...values,
  };
}
