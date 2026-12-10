import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { type TestContext, test } from 'node:test';
import {
  getWordOutcome,
} from '../../../../../../../hooks/claude/delegator/afk/command/words/get-word-outcome.ts';
import {
  getRestorePointRef,
} from '../../../../../../../hooks/claude/delegator/afk/restore-point/get-restore-point-ref.ts';
import {
  recordRestorePoint,
} from '../../../../../../../hooks/claude/delegator/afk/restore-point/record-restore-point.ts';
import {
  writeRestorePoint,
} from '../../../../../../../hooks/claude/delegator/afk/restore-point/write-restore-point.ts';
import {
  addRunToIndex,
} from '../../../../../../../hooks/claude/delegator/afk/run-index/read-run-index.ts';
import {
  readRunState,
} from '../../../../../../../hooks/claude/delegator/afk/state/read-run-state.ts';
import { runGit } from '../../../../../../helpers/run-git.ts';
import {
  type AfkRun,
  type AfkRunOptions,
  makeAfkRun,
  SESSION_ID,
} from '../../helpers/make-afk-run.ts';

const ASKING = 'asking-session';
const UNDO_AT = '2026-11-30T22:00:00.000Z';
const FILES = [{ path: 'tracked.md', text: 'handover\n' }];
const WORKTREE_BRANCH = 'feat/afk-work';

test('undoes a two-root run in its worktree and names it, the main checkout as it is', (t) => {
  const run = makeRun(t, {
    worktreeBranch: WORKTREE_BRANCH,
    state: { endedAt: new Date().toISOString(), endReason: 'off' },
  });
  const { projectRoot, workRoot } = run;
  const handover = read(workRoot, ['rev-parse', 'HEAD']);

  writeFileSync(join(workRoot, 'tracked.md'), 'run\n');
  runGit(['commit', '--quiet', '--all', '--message', 'work'], workRoot);

  const main = read(projectRoot, ['rev-parse', 'HEAD']);

  writeFileSync(join(projectRoot, 'tracked.md'), 'main checkout\n');

  const outcome = undo(run, ASKING);

  assert.deepEqual(
    [
      outcome.kind === 'text' ? outcome.text.split('\n')[1] : outcome,
      read(workRoot, ['rev-parse', 'HEAD']),
      readFileSync(join(workRoot, 'tracked.md'), 'utf8'),
      read(projectRoot, ['rev-parse', 'HEAD']),
      readFileSync(join(projectRoot, 'tracked.md'), 'utf8'),
    ],
    [`- Work tree: \`${ workRoot }\`.`, handover, 'handover\n', main, 'main checkout\n'],
  );
});

test('names no work tree for a run whose roots are equal', (t) => {
  const run = makeRun(t, { state: { endedAt: new Date().toISOString(), endReason: 'off' } });
  const outcome = undo(run, ASKING);

  assert.ok(outcome.kind === 'text');
  assert.doesNotMatch(outcome.text, /Work tree/u);
});

test('refuses a run whose worktree folder is gone before it ends this session\'s run', (t) => {
  const run = makeRun(t, { worktreeBranch: WORKTREE_BRANCH });
  const { projectRoot, workRoot } = run;

  rmSync(workRoot, { recursive: true, force: true });

  const refs = read(projectRoot, ['for-each-ref', 'refs/heads']);
  const outcome = undo(run, SESSION_ID);
  const state = readRunState(run.dataDir, SESSION_ID);

  assert.deepEqual(
    [
      outcome,
      read(projectRoot, ['for-each-ref', 'refs/heads']),
      state.kind === 'run' ? state.state.endedAt : state.kind,
    ],
    [
      {
        kind: 'failure',
        detail: `the work tree ${ workRoot } of the run ${ basename(run.state.runDirectory) } `
          + 'is gone; bring it back with git worktree prune, then git worktree add '
          + `${ workRoot } <branch>, then type /afk undo again`,
      },
      refs,
      undefined,
    ],
  );
});

test('refuses a work root left as an empty folder in the main checkout', (t) => {
  const run = makeAfkRun(t, { files: FILES });
  const { projectRoot, state } = run;
  const workRoot = join(projectRoot, '.claude', 'worktrees', 'afk');

  mkdirSync(workRoot, { recursive: true });
  addRunToIndex(run.dataDir, { runDirectory: state.runDirectory, runId: state.runId, workRoot });
  writeRestorePoint(
    state.runDirectory,
    recordRestorePoint(projectRoot, getRestorePointRef(state.runId)),
  );

  const readState = () =>
    [read(projectRoot, ['symbolic-ref', 'HEAD']), read(projectRoot, ['for-each-ref'])];
  const before = readState();
  const outcome = undo(run, ASKING);

  assert.deepEqual(
    [
      outcome.kind === 'failure' ? outcome.detail.split(';')[0] : outcome,
      readState(),
    ],
    [`the work tree ${ workRoot } of the run ${ basename(state.runDirectory) } is gone`, before],
  );
});

// A run of makeAfkRun with its entry in the machine's run index, naming its
// work root when that is a worktree, and its restore point recorded in its
// work root.
function makeRun(t: TestContext, options: AfkRunOptions): AfkRun {
  const run = makeAfkRun(t, { files: FILES, ...options });
  const { runDirectory, runId } = run.state;

  addRunToIndex(run.dataDir, {
    runDirectory,
    runId,
    ...run.workRoot === run.projectRoot ? {} : { workRoot: run.workRoot },
  });
  writeRestorePoint(runDirectory, recordRestorePoint(run.workRoot, getRestorePointRef(runId)));

  return run;
}

function undo(run: AfkRun, sessionId: string): ReturnType<typeof getWordOutcome> {
  return getWordOutcome({
    target: { dataDir: run.dataDir, sessionId },
    projectRoot: run.projectRoot,
    word: 'undo',
    rest: '',
    env: process.env,
    time: UNDO_AT,
  });
}

function read(root: string, args: readonly string[]): string {
  return runGit(args, root).trim();
}
