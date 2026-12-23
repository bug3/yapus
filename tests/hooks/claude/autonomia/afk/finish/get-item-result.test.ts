import assert from 'node:assert/strict';
import { existsSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import {
  getItemResult,
  type ItemRun,
} from '../../../../../../hooks/claude/autonomia/afk/finish/get-item-result.ts';
import {
  guardReasons,
} from '../../../../../../hooks/claude/autonomia/afk/guard/bash/guard-reasons.ts';
import type {
  RunBranch,
} from '../../../../../../hooks/claude/autonomia/afk/landing/get-run-branch.ts';
import { applyRecord } from '../../../../../../hooks/claude/autonomia/afk/record/apply-record.ts';
import {
  getJudgeDiff,
  getRestoreTreeRef,
} from '../../../../../../hooks/claude/autonomia/afk/record/get-judge-diff.ts';
import {
  hashReview,
} from '../../../../../../hooks/claude/autonomia/afk/record/judge/hash-review.ts';
import {
  readRunRows,
  type StoredRow,
} from '../../../../../../hooks/claude/shared/afk/record/read-run-rows.ts';
import type {
  FinishItem,
} from '../../../../../../hooks/shared/afk/finish-limits.ts';
import {
  getCallerGitEnv,
} from '../../../../../../hooks/shared/afk/restore/get-caller-git-env.ts';
import { runGit } from '../../../../../helpers/run-git.ts';
import { type AfkRun, makeAfkRun } from '../../../shared/afk/helpers/make-afk-run.ts';
import { makeLandingRun } from '../helpers/make-landing-run.ts';
import { writeFinish } from './write-finish.ts';

const TIME = '2026-11-30T12:00:00.000Z';
const WORK_ROOT: RunBranch = { kind: 'work-root' };
const LANDING = 'feat/landing';
const REVIEW: FinishItem = {
  id: 'F2',
  text: 'the guide reads well',
  check: { kind: 'review', paths: ['docs/**'] },
};
// REVIEW on the files at the top of the tree.
const LANDING_REVIEW: FinishItem = { ...REVIEW, check: { kind: 'review', paths: ['*.md'] } };
const TIMED: FinishItem = {
  id: 'F3',
  text: 'the time left goes to defects',
  check: { kind: 'time-used' },
};
const PUSH = 'git push origin main';
const SKIPPED = 'the guard skips this command, so the finish check does not run it; run it once '
  + 'as a Bash call, which the guard records as a skip row, then hold F1 with record hold F1 '
  + '<row>';
// The tail of F2 unjudged after reviewer a7 read its diff, as row 2
// records, and left no verdict.
const NO_VERDICT = 'row 2 records that reviewer a7 read this diff, and no verdict of it follows; '
  + 'a reviewer still running, one whose return held no readable verdict line and one whose task '
  + 'names several diffs look alike here; once it has returned, name the diff file judge_F2.diff '
  + 'alone to it and ask for its verdict line plain, APPROVE or REWORK first on the line after '
  + 'its status word, or judge F2 again with record judge F2';
// Guard rows: rows 1 and 2 hold an item whose check is their command.
const GUARD_ROWS = [
  row(1, 'skip', { guard: 'others', command: PUSH, reason: 'r' }),
  row(2, 'refuse', { guard: 'no-backup', cause: 'size', command: 'rm notes.txt', reason: 'r' }),
  row(3, 'refuse', { guard: 'no-backup', cause: 'critical-path', command: PUSH, reason: 'r' }),
  row(4, 'refuse', { guard: 'no-backup', cause: 'not-literal', command: PUSH, reason: 'r' }),
  row(5, 'decision', { subject: 's', choice: 'c', reason: 'r', wayBack: 'w' }),
  row(6, 'skip', { guard: 'others', command: 'git push', reason: 'r' }),
];

test('passes a command that exits 0, with its exit code and output', async (t) => {
  const run = makeRun(t);

  assert.deepEqual(await getItemResult(command('echo ok'), at(run)), {
    id: 'F1',
    outcome: 'pass',
    exitCode: 0,
    tail: 'ok',
  });
});

test('fails a command that exits otherwise, with its exit code and output', async (t) => {
  const run = makeRun(t);

  assert.deepEqual(
    await getItemResult(command('echo broken; exit 4'), at(run)),
    { id: 'F1', outcome: 'fail', exitCode: 4, tail: 'broken' },
  );
});

test('fails an item on the run\'s time until the last 45 minutes of a long run', async (t) => {
  const run = makeRun(t);
  const state = {
    ...run.state,
    startedAt: '2026-11-30T00:00:00.000Z',
    deadline: '2026-11-30T08:00:00.000Z',
  };
  const timed = { ...at(run), state };
  const early = await getItemResult(TIMED, { ...timed, time: '2026-11-30T07:14:59.000Z' });
  const late = await getItemResult(TIMED, { ...timed, time: '2026-11-30T07:15:00.000Z' });

  assert.deepEqual(early, { id: 'F3', outcome: 'fail', tail: '2026-11-30T07:15:00.000Z' });
  assert.deepEqual(late, { id: 'F3', outcome: 'pass' });
});

test('passes an item on the run\'s time in the last tenth of a short run', async (t) => {
  const run = makeRun(t);
  const state = {
    ...run.state,
    startedAt: '2026-11-30T00:00:00.000Z',
    deadline: '2026-11-30T01:00:00.000Z',
  };
  const timed = { ...at(run), state };
  const early = await getItemResult(TIMED, { ...timed, time: '2026-11-30T00:53:59.000Z' });
  const late = await getItemResult(TIMED, { ...timed, time: '2026-11-30T00:54:00.000Z' });

  assert.equal(early.outcome, 'fail');
  assert.equal(late.outcome, 'pass');
});

test('times out a command past its limit', async (t) => {
  const run = makeRun(t);
  const item = command('sleep 30', 1);

  assert.deepEqual(await getItemResult(item, at(run)), {
    id: 'F1',
    outcome: 'timeout',
  });
});

test('does not run a command the guard skips, naming the hold', async (t) => {
  const run = makeRun(t);
  const item = command('touch ran; git push origin main');

  assert.deepEqual(await getItemResult(item, at(run)), {
    id: 'F1',
    outcome: 'guarded',
    tail: SKIPPED,
  });
  assert.equal(existsSync(join(run.projectRoot, 'ran')), false);
});

test('does not run a command the guard refuses, with the guard\'s reason', async (t) => {
  const run = makeRun(t);

  assert.deepEqual(await getItemResult(command('rm "$X"'), at(run)), {
    id: 'F1',
    outcome: 'guarded',
    tail: guardReasons.notLiteral('$X'),
  });
});

test('does not run a command the guard would back up a file for', async (t) => {
  const run = makeRun(t);
  const path = join(realpathSync(run.projectRoot), 'notes.txt');

  writeFileSync(path, 'mine\n');
  assert.deepEqual(await getItemResult(command('rm notes.txt'), at(run)), {
    id: 'F1',
    outcome: 'guarded',
    tail: `this command removes or overwrites ${ path }, which the restore point does not hold; `
      + 'write a finish command that leaves them alone',
  });
  assert.equal(existsSync(path), true);
});

test('does not run a command that writes into the state directory', async (t) => {
  const run = makeRun(t);
  const path = join(run.dataDir, 'note.txt');
  const result = await getItemResult(command(`echo x > ${ path }`), at(run));

  assert.equal(result.outcome, 'guarded');
  assert.equal(existsSync(path), false);
});

test('passes a review whose last verdict approves the diff as it is now', (t) => {
  const run = makeReviewRun(t);
  const rows = [verdict(1, 'REWORK', hashDiff(run)), verdict(2, 'APPROVE', hashDiff(run))];

  return assertReview(run, rows, { id: 'F2', outcome: 'pass' });
});

test('fails a review whose last verdict asks for rework of the diff as it is now', (t) => {
  const run = makeReviewRun(t);
  const rows = [verdict(1, 'APPROVE', hashDiff(run)), verdict(2, 'REWORK', hashDiff(run))];

  return assertReview(run, rows, { id: 'F2', outcome: 'fail' });
});

test('keeps the verdict on the diff as it is now when one on an older diff comes later', (t) => {
  const run = makeReviewRun(t);
  const rows = [verdict(1, 'APPROVE', hashDiff(run)), verdict(2, 'REWORK', 'an older hash')];

  return assertReview(run, rows, { id: 'F2', outcome: 'pass' });
});

test('leaves a review unjudged when the item asks for more than its verdict judged', async (t) => {
  const run = makeReviewRun(t);
  const rows = [verdict(1, 'APPROVE', hashDiff(run))];
  const item = { ...REVIEW, text: `${ REVIEW.text } and explains its exit codes` };

  assert.equal((await getItemResult(item, at(run, rows))).outcome, 'unjudged');
});

test('leaves a review unjudged when its paths changed after the last verdict', (t) => {
  const run = makeReviewRun(t);
  const rows = [verdict(1, 'APPROVE', hashDiff(run))];

  writeFileSync(join(run.projectRoot, 'docs', 'new.md'), 'more\n');

  return assertReview(run, rows, { id: 'F2', outcome: 'unjudged' });
});

test('leaves a review unjudged with no verdict, or a verdict of another item', (t) => {
  const run = makeReviewRun(t);
  const other = row(1, 'verdict', { item: 'F3', verdict: 'APPROVE', hash: hashDiff(run) });

  return assertReview(run, [other], { id: 'F2', outcome: 'unjudged' });
});

test('names a reviewer that read the diff and left no verdict beneath the unjudged item', (t) => {
  const run = makeReviewRun(t);
  const rows = [judge(1), judgeAgent(2, 'a7')];

  return assertReview(run, rows, { id: 'F2', outcome: 'unjudged', tail: NO_VERDICT });
});

test('names a reviewer with no verdict though a verdict judged an older diff', async (t) => {
  const run = makeReviewRun(t);
  const rows = [
    judge(1),
    judgeAgent(2, 'a1'),
    verdict(3, 'APPROVE', 'an older hash'),
    judge(4),
    judgeAgent(5, 'a7'),
  ];
  const result = await getItemResult(REVIEW, at(run, rows));

  assert.match(result.tail ?? '', /^row 5 records that reviewer a7 read this diff/u);
});

test('adds no tail of no verdict when the reviewer\'s verdict follows its read', (t) => {
  const run = makeReviewRun(t);
  const rows = [judge(1), judgeAgent(2, 'a1'), verdict(3, 'APPROVE', hashDiff(run))];

  writeFileSync(join(run.projectRoot, 'docs', 'new.md'), 'more\n');

  return assertReview(run, rows, { id: 'F2', outcome: 'unjudged' });
});

test('adds no tail of no verdict for a reviewer whose verdict on another item follows', (t) => {
  const run = makeReviewRun(t);
  const rows = [
    judge(1),
    judgeAgent(2, 'a7'),
    row(3, 'verdict', { item: 'F3', verdict: 'APPROVE', hash: 'h', agentId: 'a7' }),
  ];

  return assertReview(run, rows, { id: 'F2', outcome: 'unjudged' });
});

test('adds no tail of no verdict when the reviewer read before the last judge row', (t) => {
  const run = makeReviewRun(t);
  const rows = [judge(1), judgeAgent(2, 'a7'), judge(3)];

  return assertReview(run, rows, { id: 'F2', outcome: 'unjudged' });
});

test('adds no tail of no verdict for a reviewer of another item', (t) => {
  const run = makeReviewRun(t);
  const rows = [judge(1), row(2, 'judge-agent', { item: 'F3', agentId: 'a7' })];

  return assertReview(run, rows, { id: 'F2', outcome: 'unjudged' });
});

test('names the missing branch, not a reviewer with no verdict, beneath the item', async (t) => {
  const run = makeReviewRun(t);
  const rows = [judge(1), judgeAgent(2, 'a7')];
  const branch: RunBranch = { kind: 'missing', name: 'feat/absent' };
  const result = await getItemResult(REVIEW, { ...at(run, rows), branch });

  assert.match(result.tail ?? '', /^finish\.json names the branch feat\/absent/u);
});

test('passes a review of a two-root run whose verdict approves the judged work root diff', (t) => {
  const run = makeAfkRun(t, {
    files: [{ path: 'docs/guide.md', text: 'old\n' }],
    worktreeBranch: 'work',
  });

  runGit(['update-ref', getRestoreTreeRef(run.state.runId), 'HEAD'], run.workRoot);
  writeFileSync(join(run.workRoot, 'docs', 'guide.md'), 'new text\n');
  writeFinish(run, { items: [REVIEW], fences: [] });
  assert.equal(applyRecord(run.state, { kind: 'judge', item: 'F2' }, TIME).kind, 'text');
  const judged = readRunRows(run.state.runDirectory).findLast(({ kind }) => kind === 'judge');
  const hash = String(judged?.fields.hash);

  return assertReview(run, [verdict(3, 'APPROVE', hash)], { id: 'F2', outcome: 'pass' });
});

test('passes a review whose verdict approves the judged diff of a branch elsewhere', async (t) => {
  const run = makeLandingRun(t, LANDING);
  const branch: RunBranch = {
    kind: 'elsewhere',
    name: LANDING,
    place: { kind: 'worktree', path: run.landingRoot },
    base: runGit(['rev-parse', 'HEAD'], run.projectRoot).trim(),
  };

  writeLandingWork(run.landingRoot);
  writeFinish(run, { branch: LANDING, items: [LANDING_REVIEW], fences: [] });
  assert.equal(applyRecord(run.state, { kind: 'judge', item: 'F2' }, TIME).kind, 'text');
  const judged = readRunRows(run.state.runDirectory).findLast(({ kind }) => kind === 'judge');
  const rows = [verdict(3, 'APPROVE', String(judged?.fields.hash))];

  assert.deepEqual(await getItemResult(LANDING_REVIEW, { ...at(run, rows), branch }), {
    id: 'F2',
    outcome: 'pass',
  });
});

test('leaves a review unjudged, naming the branch the repository does not hold', async (t) => {
  const run = makeReviewRun(t);
  const rows = [verdict(1, 'APPROVE', hashDiff(run))];
  const branch: RunBranch = { kind: 'missing', name: 'feat/absent' };

  assert.deepEqual(await getItemResult(REVIEW, { ...at(run, rows), branch }), {
    id: 'F2',
    outcome: 'unjudged',
    tail: 'finish.json names the branch feat/absent, which the repository does not hold; open '
      + 'it, or name the branch the work lands on as "branch", and revise finish.json',
  });
});

test('runs a command of a two-root run in its work root', async (t) => {
  const run = makeAfkRun(t, { worktreeBranch: 'work' });

  writeFileSync(join(run.workRoot, 'only-here.txt'), 'x\n');

  assert.deepEqual(await getItemResult(command('test -f only-here.txt && pwd -P'), at(run)), {
    id: 'F1',
    outcome: 'pass',
    exitCode: 0,
    tail: realpathSync(run.workRoot),
  });
});

test('holds an item on a skip row of its own check command', async (t) => {
  const run = makeRun(t);
  const rows = [...GUARD_ROWS, row(7, 'hold', { item: 'F1', row: 1 })];

  assert.deepEqual(await getItemResult(command(PUSH), at(run, rows)), {
    id: 'F1',
    outcome: 'held',
    tail: 'row 1 records this command as a step the guard skipped, so the finish check does not '
      + 'run it; hold F1 with record hold F1 1',
  });
});

test('guards an item on the skip row that masks the key value of its check', async (t) => {
  const run = makeRun(t);
  const rows = [row(1, 'skip', {
    guard: 'money',
    command: 'ANTHROPIC_API_KEY=*** node a.js',
    reason: 'r',
  })];

  const item = command('ANTHROPIC_API_KEY=sk-1 node a.js');

  assert.deepEqual(await getItemResult(item, at(run, rows)), {
    id: 'F1',
    outcome: 'guarded',
    tail: 'row 1 records this command as a step the guard skipped, so the finish check does not '
      + 'run it; hold F1 with record hold F1 1',
  });
});

test('guards a check that is a skipped MCP call\'s text, running nothing', async (t) => {
  const run = makeRun(t);
  const call = 'mcp__shop__create_order {"note":"`touch ran`"}';
  const rows = [row(1, 'skip', { guard: 'money', command: call, reason: 'r' })];

  assert.deepEqual(await getItemResult(command(call), at(run, rows)), {
    id: 'F1',
    outcome: 'guarded',
    tail: 'row 1 records this command as a step the guard skipped, so the finish check does not '
      + 'run it; hold F1 with record hold F1 1',
  });
  assert.equal(existsSync(join(run.projectRoot, 'ran')), false);
});

test('holds a check that is a skipped MCP call\'s text on its row', async (t) => {
  const run = makeRun(t);
  const call = 'mcp__shop__create_order {"item":"book"}';
  const rows = [
    row(1, 'skip', { guard: 'money', command: call, reason: 'r' }),
    row(2, 'hold', { item: 'F1', row: 1 }),
  ];

  assert.equal((await getItemResult(command(call), at(run, rows))).outcome, 'held');
});

test('runs a text that matches no skip row as an ordinary command', async (t) => {
  const run = makeRun(t);
  const call = 'mcp__shop__create_order {"item":"book"}';
  const rows = [row(1, 'skip', { guard: 'money', command: `${ call } `, reason: 'r' })];
  const result = await getItemResult(command(call), at(run, rows));

  assert.deepEqual([result.outcome, result.exitCode], ['fail', 127]);
});

test('holds an item on a size refusal of its own check command', async (t) => {
  const run = makeRun(t);
  const rows = [...GUARD_ROWS, row(7, 'hold', { item: 'F1', row: 2 })];

  writeFileSync(join(run.projectRoot, 'notes.txt'), 'mine\n');

  assert.equal((await getItemResult(command('rm notes.txt'), at(run, rows))).outcome, 'held');
});

test('holds no item on a refusal that names a retry, another row or a missing one', async (t) => {
  const run = makeRun(t);

  for (const guardRow of [3, 4, 5, 9]) {
    const rows = [...GUARD_ROWS, row(7, 'hold', { item: 'F1', row: guardRow })];

    assert.equal((await getItemResult(command(PUSH), at(run, rows))).outcome, 'guarded');
  }
});

test('holds no item on a skip row of another command', async (t) => {
  const run = makeRun(t);
  const rows = [...GUARD_ROWS, row(7, 'hold', { item: 'F1', row: 6 })];

  assert.equal((await getItemResult(command(PUSH), at(run, rows))).outcome, 'guarded');
});

test('holds no review item', (t) => {
  const run = makeReviewRun(t);
  const rows = [...GUARD_ROWS, row(7, 'hold', { item: 'F2', row: 1 })];

  return assertReview(run, rows, { id: 'F2', outcome: 'unjudged' });
});

test('holds no item a hold row of another item names', async (t) => {
  const run = makeRun(t);
  const rows = [...GUARD_ROWS, row(7, 'hold', { item: 'F2', row: 1 })];

  assert.equal((await getItemResult(command(PUSH), at(run, rows))).outcome, 'guarded');
});

test('holds no item whose check ran and failed, though a size refusal of it exists', async (t) => {
  const run = makeRun(t);
  const failing = 'echo broken; exit 1';
  const rows = [
    row(1, 'refuse', { guard: 'no-backup', cause: 'size', command: failing, reason: 'r' }),
    row(2, 'hold', { item: 'F1', row: 1 }),
  ];

  assert.deepEqual(await getItemResult(command(failing), at(run, rows)), {
    id: 'F1',
    outcome: 'fail',
    exitCode: 1,
    tail: 'broken',
  });
});

test('passes an item whose command passes, though it has a hold row', async (t) => {
  const run = makeRun(t);
  const rows = [
    row(1, 'refuse', { guard: 'no-backup', cause: 'size', command: 'true', reason: 'r' }),
    row(2, 'hold', { item: 'F1', row: 1 }),
  ];

  assert.equal((await getItemResult(command('true'), at(run, rows))).outcome, 'pass');
});

test('gives a failing item a live ask holds the outcome asked', async (t) => {
  const run = makeRun(t);

  assert.deepEqual(await getItemResult(command('echo broken; exit 1'), at(run, [ask(1, 'F1')])), {
    id: 'F1',
    outcome: 'asked',
    askedFrom: 'fail',
    exitCode: 1,
    tail: 'broken',
  });
});

test('gives a guarded item a live ask holds the outcome asked', async (t) => {
  const run = makeRun(t);
  const rows = [...GUARD_ROWS, ask(7, 'F1')];
  const { outcome, askedFrom } = await getItemResult(command(PUSH), at(run, rows));

  assert.deepEqual([outcome, askedFrom], ['asked', 'guarded']);
});

test('passes an item whose command passes, though a live ask holds it', async (t) => {
  const run = makeRun(t);

  assert.equal((await getItemResult(command('true'), at(run, [ask(1, 'F1')]))).outcome, 'pass');
});

test('holds an item a hold row holds, though a live ask holds it', async (t) => {
  const run = makeRun(t);
  const rows = [...GUARD_ROWS, ask(7, 'F1'), row(8, 'hold', { item: 'F1', row: 1 })];

  assert.equal((await getItemResult(command(PUSH), at(run, rows))).outcome, 'held');
});

test('fails an item whose ask a later reply row ended', async (t) => {
  const run = makeRun(t);
  const rows = [ask(1, 'F1'), row(2, 'reply', { time: TIME })];

  assert.equal((await getItemResult(command('exit 1'), at(run, rows))).outcome, 'fail');
});

test('gives an item asked before a revision of finish.json its own outcome', async (t) => {
  const run = makeRun(t);
  const rows = [ask(1, 'F1'), row(2, 'revision', { time: TIME, hash: 'h', reason: 'r' })];

  assert.deepEqual(await getItemResult(command('echo broken; exit 1'), at(run, rows)), {
    id: 'F1',
    outcome: 'fail',
    exitCode: 1,
    tail: 'broken',
  });
});

test('fails an item when a live ask holds only another item', async (t) => {
  const run = makeRun(t);

  assert.equal((await getItemResult(command('exit 1'), at(run, [ask(1, 'F2')]))).outcome, 'fail');
});

test('runs a command in the environment it is given', async (t) => {
  const run = makeRun(t);
  const item = command('echo "$AFK_PROBE"');
  const given: ItemRun = { ...at(run), env: { ...at(run).env, AFK_PROBE: 'given' } };

  assert.equal((await getItemResult(item, given)).tail, 'given');
});

test('leaves an item failing when record refuses its hold on no guard row', async (t) => {
  const run = makeRun(t);
  const item = command('exit 1');

  writeFinish(run, { items: [item], fences: [] });
  const recorded = applyRecord(run.state, { kind: 'hold', item: 'F1', row: 7 }, TIME);
  const rows = readRunRows(run.state.runDirectory);

  assert.equal(recorded.kind, 'failure');
  assert.deepEqual(rows.map(({ kind }) => kind), ['revision']);
  assert.equal((await getItemResult(item, at(run, rows))).outcome, 'fail');
});

function makeRun(t: TestContext): AfkRun {
  return makeAfkRun(t, { files: [{ path: 'docs/guide.md', text: 'old\n' }] });
}

// A run whose restore point holds the first commit, with the guide changed
// since. The new text is longer than the old: a rewrite of the same size in
// the second of the commit is not always seen by the tree stamp.
function makeReviewRun(t: TestContext): AfkRun {
  const run = makeRun(t);

  runGit(['update-ref', getRestoreTreeRef(run.state.runId), 'HEAD'], run.projectRoot);
  writeFileSync(join(run.projectRoot, 'docs', 'guide.md'), 'new text\n');

  return run;
}

async function assertReview(
  run: AfkRun,
  rows: readonly StoredRow[],
  expected: unknown,
): Promise<void> {
  assert.deepEqual(await getItemResult(REVIEW, at(run, rows)), expected);
}

// The item run of the run, with the environment and the data directory the
// finish check gives it.
function at(run: AfkRun, rows: readonly StoredRow[] = []): ItemRun {
  return {
    state: run.state,
    rows,
    env: getCallerGitEnv(process.env),
    dataDir: run.dataDir,
    branch: WORK_ROOT,
    time: TIME,
  };
}

// The work of a run on a branch in another worktree: a commit of the guide
// there, then a note left uncommitted, both under LANDING_REVIEW's paths.
function writeLandingWork(root: string): void {
  writeFileSync(join(root, 'guide.md'), 'committed\n');
  runGit(['add', '--all'], root);
  runGit(['commit', '--quiet', '--message', 'work'], root);
  writeFileSync(join(root, 'notes.md'), 'uncommitted\n');
}

function hashDiff(run: AfkRun): string {
  return hashReview(REVIEW.text, getJudgeDiff(run.projectRoot, run.state.runId, ['docs/**']));
}

function command(text: string, limitSeconds = 60): FinishItem {
  return {
    id: 'F1',
    text: 'the check passes',
    check: { kind: 'command', command: text, limitSeconds },
  };
}

function verdict(n: number, word: 'APPROVE' | 'REWORK', hash: string): StoredRow {
  return row(n, 'verdict', { item: 'F2', verdict: word, hash, agentId: 'a1' });
}

function judge(n: number): StoredRow {
  return row(n, 'judge', { item: 'F2', diff: 'judge_F2.diff', hash: 'h' });
}

function judgeAgent(n: number, agentId: string): StoredRow {
  return row(n, 'judge-agent', { item: 'F2', agentId });
}

function ask(n: number, item: string): StoredRow {
  return row(n, 'ask', {
    time: TIME,
    items: [item],
    question: 'Is the README sentence approved?',
    reason: 'plan.md:42 leaves the sentence to the person',
  });
}

function row(n: number, kind: string, fields: Readonly<Record<string, unknown>>): StoredRow {
  return { n, kind, fields: { n, kind, ...fields } };
}
