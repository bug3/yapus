import assert from 'node:assert/strict';
import { existsSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import {
  getItemResult,
  type ItemRun,
} from '../../../../../../hooks/claude/delegator/afk/finish/get-item-result.ts';
import {
  guardReasons,
} from '../../../../../../hooks/claude/delegator/afk/guard/bash/guard-reasons.ts';
import { applyRecord } from '../../../../../../hooks/claude/delegator/afk/record/apply-record.ts';
import {
  getJudgeDiff,
  getRestoreTreeRef,
} from '../../../../../../hooks/claude/delegator/afk/record/get-judge-diff.ts';
import { hashText } from '../../../../../../hooks/claude/delegator/afk/record/hash-text.ts';
import {
  readRunRows,
  type StoredRow,
} from '../../../../../../hooks/claude/delegator/afk/record/read-run-rows.ts';
import type {
  FinishItem,
} from '../../../../../../hooks/claude/delegator/afk/state/finish-limits.ts';
import { runGit } from '../../../../../helpers/run-git.ts';
import { type AfkRun, makeAfkRun } from '../helpers/make-afk-run.ts';
import { writeFinish } from './write-finish.ts';

const TIME = '2026-11-30T12:00:00.000Z';
const REVIEW: FinishItem = {
  id: 'F2',
  text: 'the guide reads well',
  check: { kind: 'review', paths: ['docs/**'] },
};
const GUARD_ROWS = [
  row(1, 'skip', { guard: 'others', command: 'git push', reason: 'r' }),
  row(2, 'refuse', { guard: 'no-backup', cause: 'size', command: 'rm -rf big', reason: 'r' }),
  row(3, 'refuse', {
    guard: 'no-backup', cause: 'critical-path', command: 'rm -rf ~', reason: 'r',
  }),
  row(4, 'refuse', { guard: 'no-backup', cause: 'not-literal', command: 'rm "$X"', reason: 'r' }),
  row(5, 'decision', { subject: 's', choice: 'c', reason: 'r', wayBack: 'w' }),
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
    tail: 'the guard skips this command, so the finish check does not run it; run it once '
      + 'as a Bash call, which the guard records as a skip row, then hold F1 with record hold '
      + 'F1 <row>',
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

test('does not run a command that writes into the plugin\'s data directory', async (t) => {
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

test('holds a failing item on a skip row or a refuse row whose cause is size', async (t) => {
  const run = makeRun(t);
  const failing = command('echo broken; exit 1');

  for (const guardRow of [1, 2]) {
    const rows = [...GUARD_ROWS, row(6, 'hold', { item: 'F1', row: guardRow })];

    assert.deepEqual(await getItemResult(failing, at(run, rows)), {
      id: 'F1',
      outcome: 'held',
      exitCode: 1,
      tail: 'broken',
    });
  }
});

test('holds no item on a refusal that names a retry or on another row', async (t) => {
  const run = makeRun(t);
  const failing = command('exit 1');

  for (const guardRow of [3, 4, 5, 9]) {
    const rows = [...GUARD_ROWS, row(6, 'hold', { item: 'F1', row: guardRow })];

    assert.equal((await getItemResult(failing, at(run, rows))).outcome, 'fail');
  }
});

test('holds no item a hold row of another item names', async (t) => {
  const run = makeRun(t);
  const rows = [...GUARD_ROWS, row(6, 'hold', { item: 'F2', row: 1 })];

  const result = await getItemResult(command('exit 1'), at(run, rows));

  assert.equal(result.outcome, 'fail');
});

test('passes a held item whose command passes', async (t) => {
  const run = makeRun(t);
  const rows = [...GUARD_ROWS, row(6, 'hold', { item: 'F1', row: 1 })];

  assert.equal((await getItemResult(command('true'), at(run, rows))).outcome, 'pass');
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

// The item run of the run, with the data directory the finish check gives it.
function at(run: AfkRun, rows: readonly StoredRow[] = []): ItemRun {
  return { state: run.state, rows, dataDir: run.dataDir };
}

function hashDiff(run: AfkRun): string {
  return hashText(getJudgeDiff(run.projectRoot, run.state.runId, ['docs/**']));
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

function row(n: number, kind: string, fields: Readonly<Record<string, unknown>>): StoredRow {
  return { n, kind, fields: { n, kind, ...fields } };
}
