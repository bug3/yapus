import assert from 'node:assert/strict';
import {
  chmodSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import {
  getSubPlanCommands,
} from '../../../../../../hooks/claude/autonomia/afk/report/get-ready-commands.ts';
import {
  getReportFacts,
  type RestorePoint,
} from '../../../../../../hooks/claude/autonomia/afk/report/get-report-facts.ts';
import type {
  SubPlanBranches,
} from '../../../../../../hooks/claude/autonomia/afk/report/sub-plans/get-sub-plan-branches.ts';
import type {
  RunState,
} from '../../../../../../hooks/claude/shared/afk/state/read-run-state.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';
import { getGitEnv, runGit } from '../../../../../helpers/run-git.ts';
import { writeFinish } from '../finish/write-finish.ts';
import { type AfkRun, makeAfkRun } from '../../../shared/afk/helpers/make-afk-run.ts';

const MASTER = '2026-12/work';
const SUB_PLAN = '2026-12/work_parser';
const EXECUTABLE = 0o755;
// The default branch of the tests' repositories, a local master origin lacks.
const LOCAL_MASTER = { name: 'master', isOnOrigin: false } as const;
// A git that logs its arguments to SHIM_LOG, then runs the git on SHIM_PATH;
// neither name starts with GIT_, which the code's git leaves out.
const LOGGING_GIT = [
  '#!/bin/sh',
  'printf \'%s\\n\' "$*" >> "$SHIM_LOG"',
  'PATH="$SHIM_PATH" exec git "$@"',
  '',
].join('\n');
// A check of whether one sub-plan branch's tip holds another's.
const PAIR_ANCESTRY = /merge-base --is-ancestor (refs\/heads\/feat\/\S+ refs\/heads\/feat\/\S+)$/u;

test('lists the master plan branches the run made, a waiting one after the one it holds', (t) => {
  const run = makeMasterRun(t, ['feat/x-c', 'feat/x-a', 'feat/x-b']);
  const root = run.projectRoot;
  const worktree = join(makeTempDir(t), 'x-a');

  const handover = recordRestorePoint(run);

  runGit(['worktree', 'add', '--quiet', '-b', 'feat/x-a', worktree], root);
  commit(worktree, 'a');
  runGit(['switch', '--quiet', '--create', 'feat/x-b', 'feat/x-a'], root);
  commit(root, 'b');
  runGit(['switch', '--quiet', '--create', 'feat/x-c'], root);
  commit(root, 'c');

  assert.deepEqual(getSubPlans(run, handover), {
    kind: 'master',
    branches: [
      {
        name: 'feat/x-a',
        place: { kind: 'worktree', path: realpathSync(worktree) },
        waitsFor: [],
      },
      { name: 'feat/x-b', place: { kind: 'none' }, waitsFor: ['feat/x-a'] },
      { name: 'feat/x-c', place: { kind: 'root' }, waitsFor: ['feat/x-a', 'feat/x-b'] },
    ],
    defaultBranch: LOCAL_MASTER,
  });
});

test('lists no branch the master plan does not name', (t) => {
  const run = makeMasterRun(t, ['feat/x-old', 'master', 'feat/x-gone', 'feat/x-a']);
  const root = run.projectRoot;

  runGit(['switch', '--quiet', '--create', 'feat/x-old'], root);
  commit(root, 'old');
  runGit(['switch', '--quiet', 'master'], root);
  const handover = recordRestorePoint(run);

  runGit(['branch', 'feat/x-a'], root);
  runGit(['branch', 'feat/x-a-s1'], root);
  commit(root, 'on master');
  runGit(['switch', '--quiet', 'feat/x-a'], root);
  commit(root, 'a');
  runGit(['switch', '--quiet', 'feat/x-a-s1'], root);
  commit(root, 'a s1');
  runGit(['branch', '--force', 'feat/x-risk'], root);

  assert.deepEqual(getSubPlans(run, handover), {
    kind: 'master',
    branches: [{ name: 'feat/x-a', place: { kind: 'none' }, waitsFor: [] }],
    defaultBranch: LOCAL_MASTER,
  });
});

test('waits for an unmerged sub-plan branch made before the handover', (t) => {
  const run = makeMasterRun(t, ['feat/x-a', 'feat/x-b']);
  const root = run.projectRoot;

  runGit(['switch', '--quiet', '--create', 'feat/x-a'], root);
  commit(root, 'a');
  const handover = recordRestorePoint(run);

  runGit(['switch', '--quiet', '--create', 'feat/x-b'], root);
  commit(root, 'b');

  assert.deepEqual(getSubPlans(run, handover), {
    kind: 'master',
    branches: [{ name: 'feat/x-b', place: { kind: 'root' }, waitsFor: ['feat/x-a'] }],
    defaultBranch: LOCAL_MASTER,
  });
});

test('waits for a branch it shares an unmerged commit with', (t) => {
  const run = makeMasterRun(t, ['feat/x-a', 'feat/x-b']);
  const root = run.projectRoot;

  const handover = recordRestorePoint(run);

  runGit(['switch', '--quiet', '--create', 'feat/x-a'], root);
  commit(root, 'a');
  runGit(['switch', '--quiet', '--create', 'feat/x-b'], root);
  commit(root, 'b');
  runGit(['switch', '--quiet', 'feat/x-a'], root);
  commit(root, 'a again');

  assert.deepEqual(getSubPlans(run, handover), {
    kind: 'master',
    branches: [
      { name: 'feat/x-a', place: { kind: 'root' }, waitsFor: [] },
      { name: 'feat/x-b', place: { kind: 'none' }, waitsFor: ['feat/x-a'] },
    ],
    defaultBranch: LOCAL_MASTER,
  });
});

test('reads no wait between siblings cut from the starting branch', (t) => {
  const run = makeMasterRun(t, ['feat/x-a', 'feat/x-b']);
  const root = run.projectRoot;

  runGit(['switch', '--quiet', '--create', 'feat/x'], root);
  commit(root, 'master plan');

  const handover = recordRestorePoint(run);

  runGit(['switch', '--quiet', '--create', 'feat/x-a'], root);
  commit(root, 'a');
  runGit(['switch', '--quiet', '--create', 'feat/x-b', 'feat/x'], root);
  commit(root, 'b');

  assert.deepEqual(getSubPlans(run, handover), {
    kind: 'master',
    branches: [
      { name: 'feat/x-a', place: { kind: 'none' }, waitsFor: [] },
      { name: 'feat/x-b', place: { kind: 'root' }, waitsFor: [] },
    ],
    defaultBranch: LOCAL_MASTER,
  });
});

test('reads no wait between siblings cut from the tip of the handover branch', (t) => {
  const run = makeMasterRun(t, ['feat/x-a', 'feat/x-b', 'feat/x-c']);
  const root = run.projectRoot;

  runGit(['switch', '--quiet', '--create', 'feat/x-a'], root);
  commit(root, 'a');

  const handover = recordRestorePoint(run);

  runGit(['switch', '--quiet', '--create', 'feat/x-b'], root);
  commit(root, 'b');
  runGit(['switch', '--quiet', '--create', 'feat/x-c', 'feat/x-a'], root);
  commit(root, 'c');

  assert.deepEqual(getSubPlans(run, handover), {
    kind: 'master',
    branches: [
      { name: 'feat/x-b', place: { kind: 'none' }, waitsFor: ['feat/x-a'] },
      { name: 'feat/x-c', place: { kind: 'root' }, waitsFor: ['feat/x-a'] },
    ],
    defaultBranch: LOCAL_MASTER,
  });
});

test('waits for a branch beneath the handover branch', (t) => {
  const run = makeMasterRun(t, ['feat/x-z', 'feat/x-a', 'feat/x-b']);
  const root = run.projectRoot;

  runGit(['switch', '--quiet', '--create', 'feat/x-z'], root);
  commit(root, 'z');
  runGit(['switch', '--quiet', '--create', 'feat/x-a'], root);
  commit(root, 'a');

  const handover = recordRestorePoint(run);

  runGit(['switch', '--quiet', '--create', 'feat/x-b'], root);
  commit(root, 'b');

  assert.deepEqual(getSubPlans(run, handover), {
    kind: 'master',
    branches: [
      { name: 'feat/x-b', place: { kind: 'root' }, waitsFor: ['feat/x-z', 'feat/x-a'] },
    ],
    defaultBranch: LOCAL_MASTER,
  });
});

test('reads no wait on a sibling still at the handover commit', (t) => {
  const run = makeMasterRun(t, ['feat/x-a', 'feat/x-b', 'feat/x-c']);
  const root = run.projectRoot;

  runGit(['switch', '--quiet', '--create', 'feat/x'], root);
  commit(root, 'master plan');

  const handover = recordRestorePoint(run);

  runGit(['switch', '--quiet', '--create', 'feat/x-a'], root);
  commit(root, 'a');
  runGit(['switch', '--quiet', '--create', 'feat/x-b', 'feat/x'], root);
  commit(root, 'b');
  runGit(['branch', 'feat/x-c', 'feat/x'], root);

  assert.deepEqual(getSubPlans(run, handover), {
    kind: 'master',
    branches: [
      { name: 'feat/x-c', place: { kind: 'none' }, waitsFor: [] },
      { name: 'feat/x-a', place: { kind: 'none' }, waitsFor: [] },
      { name: 'feat/x-b', place: { kind: 'root' }, waitsFor: [] },
    ],
    defaultBranch: LOCAL_MASTER,
  });
});

test('reads no wait between siblings made on the starting branch before the handover', (t) => {
  const run = makeMasterRun(t, ['feat/x-a', 'feat/x-b']);
  const root = run.projectRoot;

  runGit(['switch', '--quiet', '--create', 'feat/x'], root);
  commit(root, 'master plan');
  runGit(['branch', 'feat/x-a'], root);
  runGit(['branch', 'feat/x-b'], root);

  const handover = recordRestorePoint(run);

  runGit(['switch', '--quiet', 'feat/x-a'], root);
  commit(root, 'a');
  runGit(['switch', '--quiet', 'feat/x-b'], root);
  commit(root, 'b');

  assert.deepEqual(getSubPlans(run, handover), {
    kind: 'master',
    branches: [
      { name: 'feat/x-a', place: { kind: 'none' }, waitsFor: [] },
      { name: 'feat/x-b', place: { kind: 'root' }, waitsFor: [] },
    ],
    defaultBranch: LOCAL_MASTER,
  });
});

test('reads no wait between siblings made at the handover branch tip before the handover', (t) => {
  const run = makeMasterRun(t, ['feat/x-a', 'feat/x-b', 'feat/x-c']);
  const root = run.projectRoot;

  runGit(['switch', '--quiet', '--create', 'feat/x-a'], root);
  commit(root, 'a');
  runGit(['branch', 'feat/x-b'], root);
  runGit(['branch', 'feat/x-c'], root);

  const handover = recordRestorePoint(run);

  runGit(['switch', '--quiet', 'feat/x-b'], root);
  commit(root, 'b');
  runGit(['switch', '--quiet', 'feat/x-c'], root);
  commit(root, 'c');

  assert.deepEqual(getSubPlans(run, handover), {
    kind: 'master',
    branches: [
      { name: 'feat/x-b', place: { kind: 'none' }, waitsFor: ['feat/x-a'] },
      { name: 'feat/x-c', place: { kind: 'root' }, waitsFor: ['feat/x-a'] },
    ],
    defaultBranch: LOCAL_MASTER,
  });
});

test('reads no wait on a branch beneath a starting branch that is no sub-plan branch', (t) => {
  const run = makeMasterRun(t, ['feat/x-z', 'feat/x-b']);
  const root = run.projectRoot;

  runGit(['switch', '--quiet', '--create', 'feat/x'], root);
  commit(root, 'z');
  runGit(['branch', 'feat/x-z'], root);
  commit(root, 'master plan');

  const handover = recordRestorePoint(run);

  runGit(['switch', '--quiet', '--create', 'feat/x-b'], root);
  commit(root, 'b');

  assert.deepEqual(getSubPlans(run, handover), {
    kind: 'master',
    branches: [{ name: 'feat/x-b', place: { kind: 'root' }, waitsFor: [] }],
    defaultBranch: LOCAL_MASTER,
  });
});

test('reads a commit as merged when any default ref holds it', (t) => {
  const run = makeMasterRun(t, ['feat/x-a', 'feat/x-b']);
  const root = run.projectRoot;

  runGit(['update-ref', 'refs/remotes/origin/main', 'HEAD'], root);
  runGit(['symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main'], root);

  const handover = recordRestorePoint(run);

  commit(root, 'on master');
  runGit(['switch', '--quiet', '--create', 'feat/x-a'], root);
  commit(root, 'a');
  runGit(['switch', '--quiet', '--create', 'feat/x-b', 'master'], root);
  commit(root, 'b');

  assert.deepEqual(getSubPlans(run, handover), {
    kind: 'master',
    branches: [
      { name: 'feat/x-a', place: { kind: 'none' }, waitsFor: [] },
      { name: 'feat/x-b', place: { kind: 'root' }, waitsFor: [] },
    ],
    defaultBranch: { name: 'main', isOnOrigin: true },
  });
});

test('computes no waits without a readable default branch', (t) => {
  const run = makeMasterRun(t, ['feat/x-a', 'feat/x-b']);
  const root = run.projectRoot;

  runGit(['branch', '--move', 'trunk'], root);

  const handover = recordRestorePoint(run);

  runGit(['switch', '--quiet', '--create', 'feat/x-a'], root);
  commit(root, 'a');
  runGit(['switch', '--quiet', '--create', 'feat/x-b'], root);
  commit(root, 'b');

  assert.deepEqual(getSubPlans(run, handover), {
    kind: 'master',
    branches: [
      { name: 'feat/x-a', place: { kind: 'none' }, waitsFor: [] },
      { name: 'feat/x-b', place: { kind: 'root' }, waitsFor: [] },
    ],
    defaultBranch: undefined,
  });
});

test('waits for the earlier row when two branches stand at one tip', (t) => {
  const run = makeMasterRun(t, ['feat/x-b', 'feat/x-a']);
  const root = run.projectRoot;

  const handover = recordRestorePoint(run);

  runGit(['switch', '--quiet', '--create', 'feat/x-a'], root);
  commit(root, 'a');
  runGit(['branch', 'feat/x-b'], root);

  assert.deepEqual(getSubPlans(run, handover), {
    kind: 'master',
    branches: [
      { name: 'feat/x-b', place: { kind: 'none' }, waitsFor: [] },
      { name: 'feat/x-a', place: { kind: 'root' }, waitsFor: ['feat/x-b'] },
    ],
    defaultBranch: LOCAL_MASTER,
  });
});

test('puts a branch after the one it was built on where row order would wait in a cycle', (t) => {
  const run = makeMasterRun(t, ['feat/x-a', 'feat/x-b', 'feat/x-c']);
  const root = run.projectRoot;

  const handover = recordRestorePoint(run);

  runGit(['switch', '--quiet', '--create', 'feat/x-c'], root);
  commit(root, 'c shared');
  runGit(['branch', 'feat/x-b'], root);
  commit(root, 'c');
  runGit(['switch', '--quiet', 'feat/x-b'], root);
  commit(root, 'b');
  runGit(['switch', '--quiet', '--create', 'feat/x-a', 'feat/x-c'], root);
  commit(root, 'a');

  assert.deepEqual(getSubPlans(run, handover), {
    kind: 'master',
    branches: [
      { name: 'feat/x-b', place: { kind: 'none' }, waitsFor: [] },
      { name: 'feat/x-c', place: { kind: 'none' }, waitsFor: ['feat/x-b'] },
      { name: 'feat/x-a', place: { kind: 'root' }, waitsFor: ['feat/x-b', 'feat/x-c'] },
    ],
    defaultBranch: LOCAL_MASTER,
  });
});

test('lists a merge of two branches after both in the wait sequence', (t) => {
  const run = makeMasterRun(t, ['feat/x-x', 'feat/x-y', 'feat/x-v']);
  const root = run.projectRoot;

  const handover = recordRestorePoint(run);

  runGit(['switch', '--quiet', '--create', 'feat/x-v'], root);
  commit(root, 'v');
  runGit(['switch', '--quiet', '--create', 'feat/x-y', 'master'], root);
  commit(root, 'y');
  runGit(['switch', '--quiet', '--create', 'feat/x-x'], root);
  runGit(['merge', '--quiet', '--no-ff', '--no-edit', 'feat/x-v'], root);

  assert.deepEqual(getSubPlans(run, handover), {
    kind: 'master',
    branches: [
      { name: 'feat/x-y', place: { kind: 'none' }, waitsFor: [] },
      { name: 'feat/x-v', place: { kind: 'none' }, waitsFor: [] },
      { name: 'feat/x-x', place: { kind: 'root' }, waitsFor: ['feat/x-y', 'feat/x-v'] },
    ],
    defaultBranch: LOCAL_MASTER,
  });
});

test('waits for every unmerged branch it holds', (t) => {
  const run = makeMasterRun(t, ['feat/x-a', 'feat/x-b', 'feat/x-c']);
  const root = run.projectRoot;
  const handover = recordRestorePoint(run);

  runGit(['switch', '--quiet', '--create', 'feat/x-a'], root);
  commit(root, 'a');
  runGit(['switch', '--quiet', '--create', 'feat/x-b', 'master'], root);
  commit(root, 'b');
  runGit(['switch', '--quiet', '--create', 'feat/x-c'], root);
  runGit(['merge', '--quiet', '--no-ff', '--no-edit', 'feat/x-a'], root);

  assert.deepEqual(getSubPlans(run, handover), {
    kind: 'master',
    branches: [
      { name: 'feat/x-a', place: { kind: 'none' }, waitsFor: [] },
      { name: 'feat/x-b', place: { kind: 'none' }, waitsFor: [] },
      { name: 'feat/x-c', place: { kind: 'root' }, waitsFor: ['feat/x-a', 'feat/x-b'] },
    ],
    defaultBranch: LOCAL_MASTER,
  });
});

test('reads the ancestry of each pair of branches once', (t) => {
  const run = makeMasterRun(t, ['feat/x-a', 'feat/x-b', 'feat/x-c']);
  const root = run.projectRoot;
  const handover = recordRestorePoint(run);

  runGit(['switch', '--quiet', '--create', 'feat/x-a'], root);
  commit(root, 'a');
  runGit(['switch', '--quiet', '--create', 'feat/x-b'], root);
  commit(root, 'b');
  runGit(['switch', '--quiet', '--create', 'feat/x-c'], root);
  commit(root, 'c');

  assert.deepEqual(readPairChecks(t, run, handover).toSorted(), [
    'refs/heads/feat/x-a refs/heads/feat/x-b',
    'refs/heads/feat/x-a refs/heads/feat/x-c',
    'refs/heads/feat/x-b refs/heads/feat/x-a',
    'refs/heads/feat/x-b refs/heads/feat/x-c',
    'refs/heads/feat/x-c refs/heads/feat/x-a',
    'refs/heads/feat/x-c refs/heads/feat/x-b',
  ]);
});

test('reads a prunable worktree as checked out nowhere', (t) => {
  const run = makeMasterRun(t, ['feat/x-a']);
  const worktree = join(makeTempDir(t), 'x-a');

  const handover = recordRestorePoint(run);

  runGit(['worktree', 'add', '--quiet', '-b', 'feat/x-a', worktree], run.projectRoot);
  commit(worktree, 'a');
  rmSync(worktree, { recursive: true, force: true });

  assert.deepEqual(getSubPlans(run, handover), {
    kind: 'master',
    branches: [{ name: 'feat/x-a', place: { kind: 'none' }, waitsFor: [] }],
    defaultBranch: LOCAL_MASTER,
  });
});

test('gives no command for a branch of a locked worktree whose folder is gone', (t) => {
  const run = makeMasterRun(t, ['feat/x-a']);
  const root = run.projectRoot;
  const worktree = join(makeTempDir(t), 'x-a');

  const handover = recordRestorePoint(run);

  runGit(['worktree', 'add', '--quiet', '-b', 'feat/x-a', worktree], root);
  commit(worktree, 'a');
  const path = realpathSync(worktree);

  runGit(['worktree', 'lock', worktree], root);
  rmSync(worktree, { recursive: true, force: true });

  const branch = { name: 'feat/x-a', place: { kind: 'locked', path }, waitsFor: [] } as const;

  assert.deepEqual([getSubPlans(run, handover), getSubPlanCommands(branch, LOCAL_MASTER, root)], [
    { kind: 'master', branches: [branch], defaultBranch: LOCAL_MASTER },
    undefined,
  ]);
});

test('reads a run without a master plan as a single plan', (t) => {
  const run = makeMasterRun(t, ['feat/x-a']);
  const root = run.projectRoot;
  const single = join(root, '.yapus', 'plans', SUB_PLAN);

  mkdirSync(single, { recursive: true });
  writeFileSync(join(single, 'plan.md'), '# parser\n\n## Slices\n\n| Id | Branch |\n');
  const handover = recordRestorePoint(run);

  runGit(['switch', '--quiet', '--create', 'feat/x-a'], root);
  commit(root, 'a');

  assert.deepEqual(
    [
      getSubPlans(run, handover, { plan: undefined }),
      getSubPlans(run, handover, { plan: SUB_PLAN }),
      getSubPlans(run, handover, { plan: '2026-12/absent' }),
    ],
    [{ kind: 'single' }, { kind: 'single' }, { kind: 'single' }],
  );
});

test('reads the default branch from the origin HEAD', (t) => {
  const run = makeMasterRun(t, ['feat/x-a', 'feat/x-b']);
  const root = run.projectRoot;

  runGit(['branch', 'develop'], root);
  runGit(['config', 'init.defaultBranch', 'develop'], root);
  runGit(['switch', '--quiet', '--create', 'feat/x-a'], root);
  commit(root, 'a');
  runGit(['update-ref', 'refs/remotes/origin/trunk', 'HEAD'], root);
  runGit(['symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/trunk'], root);
  const handover = recordRestorePoint(run);

  runGit(['switch', '--quiet', '--create', 'feat/x-b'], root);
  commit(root, 'b');

  const fromOrigin = getSubPlans(run, handover);

  runGit(['symbolic-ref', '--delete', 'refs/remotes/origin/HEAD'], root);

  const fromConfig = getSubPlans(run, handover);

  runGit(['config', 'init.defaultBranch', ''], root);

  assert.deepEqual([fromOrigin, fromConfig, getSubPlans(run, handover)], [
    {
      kind: 'master',
      branches: [{ name: 'feat/x-b', place: { kind: 'root' }, waitsFor: [] }],
      defaultBranch: { name: 'trunk', isOnOrigin: true },
    },
    {
      kind: 'master',
      branches: [{ name: 'feat/x-b', place: { kind: 'root' }, waitsFor: ['feat/x-a'] }],
      defaultBranch: { name: 'develop', isOnOrigin: false },
    },
    {
      kind: 'master',
      branches: [{ name: 'feat/x-b', place: { kind: 'root' }, waitsFor: ['feat/x-a'] }],
      defaultBranch: LOCAL_MASTER,
    },
  ]);
});

test('merges no default branch the repository lacks', (t) => {
  const run = makeMasterRun(t, ['feat/x-a', 'feat/x-b']);
  const root = run.projectRoot;

  runGit(['config', 'init.defaultBranch', 'main'], root);
  runGit(['switch', '--quiet', '--create', 'feat/x-a'], root);
  commit(root, 'a');
  runGit(['switch', '--quiet', 'master'], root);
  runGit(['merge', '--quiet', '--ff-only', 'feat/x-a'], root);
  const handover = recordRestorePoint(run);

  runGit(['switch', '--quiet', '--create', 'feat/x-b'], root);
  commit(root, 'b');

  assert.deepEqual(getSubPlans(run, handover), {
    kind: 'master',
    branches: [{ name: 'feat/x-b', place: { kind: 'root' }, waitsFor: [] }],
    defaultBranch: LOCAL_MASTER,
  });
});

test('reads a branch column of any letter case', (t) => {
  const run = makeMasterRun(t, ['feat/x-a']);
  const root = run.projectRoot;
  const plan = join(root, '.yapus', 'plans', MASTER, 'plan.md');

  const text = readFileSync(plan, 'utf8');

  writeFileSync(plan, text.replace('| Depth | Branch |', '| depth | branch |'));
  const handover = recordRestorePoint(run);

  runGit(['switch', '--quiet', '--create', 'feat/x-a'], root);
  commit(root, 'a');

  assert.deepEqual(getSubPlans(run, handover), {
    kind: 'master',
    branches: [{ name: 'feat/x-a', place: { kind: 'root' }, waitsFor: [] }],
    defaultBranch: LOCAL_MASTER,
  });
});

test('reads a Branch cell with no code span', (t) => {
  const run = makeMasterRun(t, ['feat/x-a', 'feat/x-b']);
  const root = run.projectRoot;
  const plan = join(root, '.yapus', 'plans', MASTER, 'plan.md');

  const text = readFileSync(plan, 'utf8');

  writeFileSync(plan, text.replaceAll(/`(feat\/x-[ab])`/gu, '$1'));
  const handover = recordRestorePoint(run);

  runGit(['switch', '--quiet', '--create', 'feat/x-a'], root);
  commit(root, 'a');
  runGit(['switch', '--quiet', '--create', 'feat/x-b'], root);
  commit(root, 'b');

  assert.deepEqual(getSubPlans(run, handover), {
    kind: 'master',
    branches: [
      { name: 'feat/x-a', place: { kind: 'none' }, waitsFor: [] },
      { name: 'feat/x-b', place: { kind: 'root' }, waitsFor: ['feat/x-a'] },
    ],
    defaultBranch: LOCAL_MASTER,
  });
});

test('reads a candidate master plan the run did not take as a single plan', (t) => {
  const run = makeMasterRun(t, ['feat/x-a']);
  const root = run.projectRoot;
  const plan = join(root, '.yapus', 'plans', MASTER, 'plan.md');
  const candidate = { planSource: 'candidate' } as const;

  writeFileSync(plan, `${ readFileSync(plan, 'utf8') }\n## Acceptance\n\n- A1. Done.\n`);
  const handover = recordRestorePoint(run);

  runGit(['switch', '--quiet', '--create', 'feat/x-a'], root);
  commit(root, 'a');

  const untaken = getSubPlans(run, handover, candidate);

  const check = { kind: 'command', command: 'true' };

  writeFinish(run, { items: [{ id: 'F1', text: 'Done.', criterion: 'A1', check }], fences: [] });

  assert.deepEqual([untaken, getSubPlans(run, handover, candidate)], [
    { kind: 'single' },
    {
      kind: 'master',
      branches: [{ name: 'feat/x-a', place: { kind: 'root' }, waitsFor: [] }],
      defaultBranch: LOCAL_MASTER,
    },
  ]);
});

// A run on the master plan MASTER, whose Sub-plans rows name the branches in
// order, in a repository whose default branch is master, with a branch
// feat/x-risk that a table after the Sub-plans section names.
function makeMasterRun(t: TestContext, branches: readonly string[]): AfkRun {
  const rows = branches.map((branch, index) =>
    `| SP${ String(index + 1) } | part | deep | \`${ branch }\`, from the tip before it |`);
  const text = [
    '# work',
    '',
    '## Sub-plans',
    '',
    '| Id | Name | Depth | Branch |',
    '|---|---|---|---|',
    ...rows,
    '| SP9 | spare | quick | none |',
    '',
    '## Risks',
    '',
    '| Id | Branch |',
    '|---|---|',
    '| R1 | `feat/x-risk` |',
    '',
  ].join('\n');
  const run = makeAfkRun(t, {
    files: [{ path: `.yapus/plans/${ MASTER }/plan.md`, text }],
    state: { plan: MASTER, planSource: 'master' },
  });

  runGit(['branch', '--move', 'master'], run.projectRoot);
  // The code's git drops the GIT_* variables that isolate a test's git, so it
  // reads the machine's global and system config; an empty local value
  // overrides both and reads as unset.
  runGit(['config', 'init.defaultBranch', ''], run.projectRoot);
  runGit(['branch', 'feat/x-risk'], run.projectRoot);

  return run;
}

// The copy of every branch under the run's restore point, as the run's start
// records it, and the handover: HEAD and the branch checked out.
function recordRestorePoint(run: AfkRun): RestorePoint {
  const root = run.projectRoot;
  const head = runGit(['rev-parse', 'HEAD'], root).trim();
  const branch = runGit(['branch', '--show-current'], root).trim();
  const lines = runGit(['for-each-ref', '--format=%(refname) %(objectname)', 'refs/heads'], root)
    .split('\n')
    .filter((line) => line !== '');

  for (const line of lines) {
    const [ref = '', value = ''] = line.split(' ');

    const copy = `refs/yapus/afk/${ run.state.runId }/${ ref.slice('refs/'.length) }`;

    runGit(['update-ref', copy, value], root);
  }

  return {
    commit: head,
    workTree: head,
    branch: branch === '' ? undefined : `refs/heads/${ branch }`,
  };
}

function commit(cwd: string, message: string): void {
  runGit(['commit', '--quiet', '--allow-empty', '--message', message], cwd);
}

function getSubPlans(
  run: AfkRun,
  handover: RestorePoint,
  state: Partial<RunState> = {},
): SubPlanBranches {
  const env = getGitEnv(process.env);

  return getReportFacts({ ...run.state, ...state }, handover, env).subPlans;
}

// The checks of one sub-plan branch's tip against another's that reading the
// sub-plans runs, each as its two refs, read through LOGGING_GIT first on PATH.
function readPairChecks(t: TestContext, run: AfkRun, handover: RestorePoint): string[] {
  const bin = makeTempDir(t);
  const log = join(bin, 'git.log');
  const git = join(bin, 'git');
  const env = getGitEnv(process.env);

  writeFileSync(log, '');
  writeFileSync(git, LOGGING_GIT);
  chmodSync(git, EXECUTABLE);
  getReportFacts(run.state, handover, {
    ...env,
    PATH: `${ bin }:${ env.PATH ?? '' }`,
    SHIM_LOG: log,
    SHIM_PATH: env.PATH,
  });

  return readFileSync(log, 'utf8').split('\n').flatMap((line) => {
    const pair = PAIR_ANCESTRY.exec(line)?.[1];

    return pair === undefined ? [] : [pair];
  });
}
