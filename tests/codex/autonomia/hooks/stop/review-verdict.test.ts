import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  ledger, reserve, snapshot,
} from '../../../../../hooks/codex/orchestra/jobs/ledger.ts';
import { readRunRows } from '../../../../../hooks/claude/shared/afk/record/read-run-rows.ts';
import { writeFinish } from '../../../../hooks/claude/autonomia/afk/finish/write-finish.ts';
import { makeTempDir } from '../../../../helpers/make-temp-dir.ts';
import { GOALS, readState } from '../helpers/make-codex-run.ts';
import { answerStop } from '../helpers/make-place.ts';
import {
  judge, latestJudge, REVIEW, reviewRun, startReview,
} from '../helpers/review-run.ts';

test('finishes on a bound APPROVE despite a change outside the reviewed paths', (t) => {
  const current = reviewRun(t);
  const { hook, run } = current;

  answerStop(hook);
  const review = latestJudge(run);
  const job = startReview(hook, { review });

  job.complete('APPROVE');
  writeFileSync(join(run.workRoot, 'other.txt'), 'unrelated\n');
  answerStop(hook);

  assert.equal(readState(current).endReason, 'finished');
  assert.partialDeepStrictEqual(readRunRows(run.state.runDirectory).at(-1)?.fields, {
    kind: 'verdict', agentId: job.id, hash: review.hash, item: 'F1', verdict: 'APPROVE',
  });
});

test('keeps the hash at start when a later judge sees changed paths', (t) => {
  const current = reviewRun(t);
  const { hook, run } = current;
  const review = judge(current);
  const job = startReview(hook, { review });

  writeFileSync(join(run.workRoot, 'tracked.txt'), 'another change\n');
  judge(current);
  job.complete('APPROVE');
  answerStop(hook);

  assert.equal(readState(current).endedAt, undefined);
  const rows = readRunRows(run.state.runDirectory);

  assert.equal(rows.find(({ kind }) => kind === 'verdict')?.fields.hash, review.hash);
});

test('offers a new review after the reviewed text changes', (t) => {
  const current = reviewRun(t);
  const { hook, run } = current;

  startReview(hook, { review: judge(current) }).complete('APPROVE');
  const rows = readRunRows(run.state.runDirectory);

  writeFinish(run, { goals: GOALS, items: [{ ...REVIEW, text: 'check more' }], fences: [] },
    rows.map(({ fields }) => fields));
  assert.match(String(answerStop(hook)?.reason), /finishItem.*F1/u);
  assert.equal(readState(current).endedAt, undefined);
  assert.deepEqual(readRunRows(run.state.runDirectory).map(({ kind }) => kind),
    ['revision', 'judge', 'revision', 'verdict', 'judge']);
});

test('records REWORK once across stops and keeps the item failing without an ask', (t) => {
  const current = reviewRun(t);
  const { hook, run } = current;

  startReview(hook, { review: judge(current) }).complete('REWORK');
  assert.match(String(answerStop(hook)?.reason), /F1 fail.*rework/u);
  assert.match(String(answerStop(hook)?.reason), /F1 fail/u);
  assert.deepEqual(readRunRows(run.state.runDirectory).map(({ kind }) => kind),
    ['revision', 'judge', 'verdict']);
});

test('waits for the bound job and ignores ordinary reviews and another run', (t) => {
  const current = reviewRun(t);
  const { hook, run } = current;
  const review = judge(current);

  startReview(hook, { call: 'ordinary' }).complete('APPROVE');
  const other = { ...review, runId: '2025-01-01T00-00-00Z' };

  startReview(hook, { call: 'other', review: other }).complete('APPROVE');
  const job = startReview(hook, { review });

  assert.ok(String(answerStop(hook)?.reason).includes(job.id));
  assert.deepEqual(readRunRows(run.state.runDirectory).map(({ kind }) => kind),
    ['revision', 'judge']);
  job.complete('APPROVE');
  answerStop(hook);
  assert.equal(readState(current).endReason, 'finished');
});

test('shows REWORK on the new hash even while the previous ask is live', (t) => {
  const { hook, run } = reviewRun(t);

  answerStop(hook);
  answerStop(hook);
  writeFileSync(join(run.workRoot, 'tracked.txt'), 'another change\n');
  assert.match(String(answerStop(hook)?.reason), /finishItem.*F1/u);
  startReview(hook, { review: latestJudge(run) }).complete('REWORK');
  assert.match(String(answerStop(hook)?.reason), /F1 fail.*rework/u);
});

test('stops polling a bound review whose controller is gone', (t) => {
  const { hook, run } = reviewRun(t);
  const directory = join(hook.runtime, 'orchestra');

  answerStop(hook);
  startReview(hook, { review: latestJudge(run) });
  const saved = snapshot(directory);

  writeFileSync(ledger(directory), JSON.stringify({
    ...saved, jobs: saved.jobs.map((job) => ({ ...job, pid: 2147483647 })),
  }));
  assert.match(String(answerStop(hook)?.reason), /controller.*Asked/u);
});

test('reports a verdict write failure and retries the completed APPROVE', (t) => {
  const current = reviewRun(t);
  const { hook, run } = current;
  const bin = makeTempDir(t);

  answerStop(hook);
  startReview(hook, { review: latestJudge(run) }).complete('APPROVE');
  writeFileSync(join(bin, 'bash'), '#!/bin/sh\n'
    + 'case "$2" in */verdict/codex) echo "write failed" >&2; exit 2;; esac\n'
    + 'exec /bin/bash "$@"\n', { mode: 0o700 });
  const env = { ...hook.env, PATH: `${ bin }:${ hook.env.PATH ?? '' }` };
  const answer = answerStop({ ...hook, env });

  assert.match(String(answer?.reason), /write failed/u);
  assert.deepEqual(readRunRows(run.state.runDirectory).map(({ kind }) => kind),
    ['revision', 'judge']);
  answerStop(hook);
  assert.equal(readState(current).endReason, 'finished');
});

test('asks once after a refused start reaches its launch limit', (t) => {
  const { hook, run } = reviewRun(t);

  answerStop(hook);
  assert.equal(reserve(join(hook.runtime, 'orchestra'), {
    role: 'diff-reviewer', generation: 1, tree: 'tree', call: 'limited', limit: 0, capacity: 1,
    review: latestJudge(run),
  }).kind, 'over-limit');
  assert.match(String(answerStop(hook)?.reason), /Asked/u);
  answerStop(hook);
  assert.equal(readRunRows(run.state.runDirectory).filter(({ kind }) => kind === 'ask').length, 1);
});

test('asks once after a job ends without a verdict', (t) => {
  const current = reviewRun(t);
  const { hook, run } = current;

  answerStop(hook);
  startReview(hook, { review: latestJudge(run) }).complete('INCOMPLETE');
  assert.match(String(answerStop(hook)?.reason), /Asked/u);
  answerStop(hook);
  assert.deepEqual(readRunRows(run.state.runDirectory)
    .filter(({ kind }) => kind === 'ask' || kind === 'verdict').map(({ kind }) => kind), ['ask']);
});
