import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { readRunRows } from '../../../../../hooks/claude/shared/afk/record/read-run-rows.ts';
import { writeFinish } from '../../../../hooks/claude/autonomia/afk/finish/write-finish.ts';
import { GOALS, makeCodexRun, readState } from '../helpers/make-codex-run.ts';
import { answerStop } from '../helpers/make-place.ts';
import { judge, latestJudge, REVIEW, reviewRun } from '../helpers/review-run.ts';

test('prepares the review at Stop and asks once if no job starts by the next Stop', (t) => {
  const { hook, run } = reviewRun(t);
  const answer = answerStop(hook);

  assert.equal(answer?.decision, 'block');
  assert.match(String(answer.reason), /start.*diff-reviewer.*finishItem.*F1/u);
  assert.doesNotMatch(String(answer.reason), /record judge/u);
  assert.deepEqual(readRunRows(run.state.runDirectory).map(({ kind }) => kind),
    ['revision', 'judge']);
  assert.match(readFileSync(join(run.state.runDirectory, 'judge/F1.diff'), 'utf8'), /\+changed/u);
  assert.match(String(answerStop(hook)?.reason), /Asked/u);
  assert.match(String(answerStop(hook)?.systemMessage), /^AFK is waiting/u);
  assert.equal(readRunRows(run.state.runDirectory).filter(({ kind }) => kind === 'ask').length, 1);
});

test('opens a new review after an ask without judging unchanged work twice', (t) => {
  const { hook, run } = reviewRun(t);

  answerStop(hook);
  const first = latestJudge(run);

  assert.doesNotMatch(String(answerStop(hook)?.reason), /finishItem/u);
  writeFileSync(join(run.workRoot, 'other.txt'), 'unrelated\n');
  assert.match(String(answerStop(hook)?.systemMessage), /^AFK is waiting/u);
  assert.deepEqual(readRunRows(run.state.runDirectory).map(({ kind }) => kind),
    ['revision', 'judge', 'ask']);
  writeFileSync(join(run.workRoot, 'tracked.txt'), 'changed again\n');
  const next = answerStop(hook);

  assert.equal(next?.decision, 'block');
  assert.match(String(next.reason), /finishItem.*F1/u);
  assert.notEqual(latestJudge(run).hash, first.hash);
  assert.doesNotMatch(String(answerStop(hook)?.reason), /finishItem/u);
});

test('offers a review when an asked empty diff gains work', (t) => {
  const { hook, run } = makeCodexRun(t);

  writeFinish(run, { goals: GOALS, items: [REVIEW], fences: [] });
  answerStop(hook);
  answerStop(hook);
  assert.match(String(answerStop(hook)?.systemMessage), /^AFK is waiting/u);
  writeFileSync(join(run.workRoot, 'tracked.txt'), 'new work\n');
  assert.match(String(answerStop(hook)?.reason), /finishItem.*F1/u);
});

test('asks again with the new cause when the review of an asked item does not start', (t) => {
  const { hook, run } = makeCodexRun(t);

  writeFinish(run, { goals: GOALS, items: [REVIEW], fences: [] });
  answerStop(hook);
  answerStop(hook);
  writeFileSync(join(run.workRoot, 'tracked.txt'), 'new work\n');
  assert.match(String(answerStop(hook)?.reason), /finishItem.*F1/u);
  assert.match(String(answerStop(hook)?.reason), /The review did not start\. Asked/u);
  assert.equal(readRunRows(run.state.runDirectory).at(-1)?.fields.reason,
    'The review did not start');
  assert.match(String(answerStop(hook)?.systemMessage), /^AFK is waiting/u);
});

test('offers the first start even after the main agent ran record judge', (t) => {
  const current = reviewRun(t);

  judge(current);
  assert.match(String(answerStop(current.hook)?.reason), /finishItem.*F1/u);
  assert.deepEqual(readRunRows(current.run.state.runDirectory).map(({ kind }) => kind),
    ['revision', 'judge']);
});

test('explains an empty diff and asks only on its second Stop', (t) => {
  const codexRun = makeCodexRun(t);
  const { hook, run } = codexRun;

  writeFinish(run, {
    goals: GOALS,
    items: [{ id: 'F1', text: 'read it', check: { kind: 'review', paths: ['tracked.txt'] } }],
    fences: [],
  });

  const answer = answerStop(hook);

  assert.match(String(answer?.reason), /the diff of F1 is empty/u);
  assert.doesNotMatch(String(answer?.reason), /record judge/u);
  assert.deepEqual(readRunRows(run.state.runDirectory).map(({ kind }) => kind), ['revision']);
  assert.match(String(answerStop(hook)?.reason), /Asked/u);
  assert.match(String(readRunRows(run.state.runDirectory).at(-1)?.fields.reason),
    /diff of F1 is empty/u);
  assert.match(String(answerStop(hook)?.systemMessage),
    /^AFK is waiting for you since .*\nF1: Which command can check the review items/u);
  assert.equal(readState(codexRun).endedAt, undefined);
  assert.deepEqual(readRunRows(run.state.runDirectory).map(({ kind }) => kind),
    ['revision', 'ask']);
});

test('gives a missing branch its own repair turn after an empty diff', (t) => {
  const { hook, run } = makeCodexRun(t);
  const list = { goals: GOALS, items: [REVIEW], fences: [] };

  writeFinish(run, list);
  answerStop(hook);
  const rows = readRunRows(run.state.runDirectory);

  writeFinish(run, { ...list, branch: 'missing' }, rows.map(({ fields }) => fields));
  assert.match(String(answerStop(hook)?.reason), /branch missing.*open it/u);
  assert.deepEqual(readRunRows(run.state.runDirectory).map(({ kind }) => kind),
    ['revision', 'revision']);
  assert.match(String(answerStop(hook)?.reason), /Asked/u);
  assert.match(String(readRunRows(run.state.runDirectory).at(-1)?.fields.reason), /branch missing/u);
});

test('keeps failed commands active when a review has to wait', (t) => {
  const { hook, run } = makeCodexRun(t);

  writeFinish(run, {
    goals: GOALS,
    items: [
      { id: 'F1', text: 'review', check: { kind: 'review', paths: ['tracked.txt'] } },
      { id: 'F2', text: 'fail', check: { kind: 'command', command: 'false' } },
    ],
    fences: [],
  });

  answerStop(hook);
  assert.match(String(answerStop(hook)?.reason), /Asked/u);
  const next = answerStop(hook);

  assert.equal(next?.decision, 'block');
  assert.match(String(next.reason), /F1 asked\nF2 fail, exit 1/u);
  assert.deepEqual(readRunRows(run.state.runDirectory).at(-1)?.fields.items, ['F1']);
});
