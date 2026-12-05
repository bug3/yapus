import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getRework } from '../../../../../hooks/claude/delegator/report/get-rework.ts';
import type {
  EndRow,
  LaunchRow,
  ReturnRow,
} from '../../../../../hooks/claude/delegator/record-agent-row.ts';
import { readShippedWords } from '../read-shipped-words.ts';

const WORDS = readShippedWords();

const END: EndRow = {
  time: '2026-10-24T10:00:00Z',
  hook: 'end',
  sessionId: 's1',
  subject: 'delegator:builder',
  promptId: undefined,
  toolUseId: undefined,
  agentId: 'a',
  status: 'completed',
  model: undefined,
  outputFile: undefined,
  durationMs: undefined,
  tokens: undefined,
  toolUses: undefined,
  word: undefined,
  length: undefined,
  capped: false,
};
const JUDGE: ReturnRow = {
  time: '2026-10-24T10:05:00Z',
  hook: 'return',
  sessionId: 's1',
  subject: 'delegator:diff-reviewer',
  allowed: true,
  reason: '',
  agentId: 'b',
  status: 'DONE',
  verdict: 'REWORK',
  length: 9,
  turns: undefined,
  toolUses: undefined,
  tokens: undefined,
  durationMs: undefined,
  model: undefined,
};

test('lands one REWORK on the latest builder before it, not on every builder', () => {
  const rework = getRework([
    { ...END, time: 't1' },
    { ...END, agentId: 'c', time: 't3' },
    { ...JUDGE, time: 't4' },
  ], WORDS);

  assert.deepEqual(rework, { builders: 2, reworked: 1, finishers: 0, reworkedFinishers: 0,
    planReviews: 0, reworkedPlanReviews: 0 });
});

test('lands each REWORK on the latest builder before it when judges interleave', () => {
  const rework = getRework([
    { ...END, time: 't1' },
    { ...JUDGE, time: 't2' },
    { ...END, agentId: 'c', time: 't3' },
    { ...JUDGE, agentId: 'f', time: 't4' },
  ], WORDS);

  assert.deepEqual(rework, { builders: 2, reworked: 2, finishers: 0, reworkedFinishers: 0,
    planReviews: 0, reworkedPlanReviews: 0 });
});

test('lands no REWORK on a builder of another session', () => {
  const rework = getRework([
    { ...END, sessionId: 's2', time: 't1' },
    { ...JUDGE, time: 't2' },
  ], WORDS);

  assert.deepEqual(rework, { builders: 1, reworked: 0, finishers: 0, reworkedFinishers: 0,
    planReviews: 0, reworkedPlanReviews: 0 });
});

test('counts a builder once however many returns land on it', () => {
  const rework = getRework([
    { ...END, time: 't1' },
    { ...JUDGE, time: 't2' },
    { ...JUDGE, subject: 'delegator:builder', agentId: 'a', time: 't3', verdict: undefined },
    { ...JUDGE, agentId: 'f', time: 't4', verdict: 'REVISE' },
  ], WORDS);

  assert.deepEqual(rework, { builders: 1, reworked: 1, finishers: 0, reworkedFinishers: 0,
    planReviews: 0, reworkedPlanReviews: 0 });
});

test('keeps sessions apart and ignores other builders statuses and verdicts', () => {
  const rework = getRework([
    { ...END, time: 't1' },
    { ...END, agentId: 'd', sessionId: 's2', time: 't1' },
    { ...END, agentId: 'e', status: 'async_launched', time: 't2' },
    { ...JUDGE, time: 't4' },
    { ...JUDGE, sessionId: 's2', time: 't5', verdict: 'APPROVE' },
  ], WORDS);

  assert.deepEqual(rework, { builders: 2, reworked: 1, finishers: 0, reworkedFinishers: 0,
    planReviews: 0, reworkedPlanReviews: 0 });
});

test('counts REVISE and counts nothing for a return before any builder in its session', () => {
  const earlier = { ...JUDGE, time: 't0', verdict: 'REVISE' };

  assert.deepEqual(
    getRework([{ ...END, time: 't1' }, earlier], WORDS),
    { builders: 1, reworked: 0, finishers: 0, reworkedFinishers: 0,
      planReviews: 0, reworkedPlanReviews: 0 },
  );
  assert.deepEqual(
    getRework([{ ...END, time: 't1' }, { ...JUDGE, time: 't2', verdict: 'REVISE' }], WORDS),
    { builders: 1, reworked: 1, finishers: 0, reworkedFinishers: 0,
      planReviews: 0, reworkedPlanReviews: 0 },
  );
});

test('counts a builder that only returned as reworked by a later REWORK', () => {
  const builderReturn: ReturnRow = {
    ...JUDGE,
    time: '2026-10-24T10:00:00Z',
    subject: 'delegator:builder',
    agentId: 'a',
    verdict: undefined,
  };

  assert.deepEqual(
    getRework([builderReturn, JUDGE], WORDS),
    { builders: 1, reworked: 1, finishers: 0, reworkedFinishers: 0,
      planReviews: 0, reworkedPlanReviews: 0 },
  );
});

test('lands a builder REWORK and the REWORK of the main agent repair once on the builder', () => {
  const rework = getRework([
    { ...END, time: 't1' },
    { ...JUDGE, time: 't2' },
    { ...JUDGE, agentId: 'f', time: 't3' },
  ], WORDS);

  assert.deepEqual(rework, { builders: 1, reworked: 1, finishers: 0, reworkedFinishers: 0,
    planReviews: 0, reworkedPlanReviews: 0 });
});

test('lands a REWORK of the main agent repair after an APPROVE on no builder', () => {
  const rework = getRework([
    { ...END, time: 't1' },
    { ...JUDGE, time: 't2', verdict: 'APPROVE' },
    { ...JUDGE, agentId: 'f', time: 't3' },
  ], WORDS);

  assert.deepEqual(rework, { builders: 1, reworked: 0, finishers: 0, reworkedFinishers: 0,
    planReviews: 0, reworkedPlanReviews: 0 });
});

test('lands a REWORK on a background builder whose own return carries a second line', () => {
  const rework = getRework([
    { ...END, status: 'async_launched', time: 't0' },
    { ...JUDGE, subject: 'delegator:builder', agentId: 'a', time: 't1', verdict: 'DONE' },
    { ...JUDGE, time: 't2' },
  ], WORDS);

  assert.deepEqual(rework, { builders: 1, reworked: 1, finishers: 0, reworkedFinishers: 0,
    planReviews: 0, reworkedPlanReviews: 0 });
});

test('lands a REWORK on the builder past another subagent multi-line return', () => {
  const rework = getRework([
    { ...END, time: 't1' },
    { ...JUDGE, subject: 'delegator:researcher', agentId: 'r', time: 't2', verdict: 'Found' },
    { ...JUDGE, time: 't3' },
  ], WORDS);

  assert.deepEqual(rework, { builders: 1, reworked: 1, finishers: 0, reworkedFinishers: 0,
    planReviews: 0, reworkedPlanReviews: 0 });
});

test('lands no REWORK on a builder when its session has no builder', () => {
  const rework = getRework([
    { ...END, sessionId: 's2', time: 't1' },
    { ...JUDGE, time: 't2' },
    { ...JUDGE, agentId: 'f', time: 't3', verdict: 'REVISE' },
  ], WORDS);

  assert.deepEqual(rework, { builders: 1, reworked: 0, finishers: 0, reworkedFinishers: 0,
    planReviews: 0, reworkedPlanReviews: 0 });
});

const FINISHER: EndRow = { ...END, subject: 'delegator:finisher', agentId: 'f', time: 't2' };
const NESTED_LAUNCH: LaunchRow = {
  time: 't2',
  hook: 'launch',
  sessionId: 's1',
  subject: 'delegator:diff-reviewer',
  allowed: true,
  reason: '',
  description: '[deep] S1 review the slice',
  toolUseId: 'toolu_b',
  promptId: undefined,
  model: undefined,
  effort: undefined,
  callerId: 'f',
};
const JUDGE_END: EndRow = {
  ...END,
  subject: 'delegator:diff-reviewer',
  agentId: 'b',
  toolUseId: 'toolu_b',
  time: 't3',
};

test('lands a REWORK from a reviewer a finisher launched on it and on no builder', () => {
  const rework = getRework([
    { ...END, time: 't1' },
    NESTED_LAUNCH,
    JUDGE_END,
    { ...JUDGE, time: 't3' },
    { ...FINISHER, time: 't4' },
  ], WORDS);

  assert.deepEqual(rework, { builders: 1, reworked: 0, finishers: 1, reworkedFinishers: 1,
    planReviews: 0, reworkedPlanReviews: 0 });
});

test('counts a finisher once however many of its reviewers send it back', () => {
  const rework = getRework([
    NESTED_LAUNCH,
    JUDGE_END,
    { ...JUDGE, time: 't3' },
    { ...NESTED_LAUNCH, toolUseId: 'toolu_g' },
    { ...JUDGE_END, agentId: 'g', toolUseId: 'toolu_g' },
    { ...JUDGE, agentId: 'g', time: 't3', verdict: 'REVISE' },
    { ...FINISHER, time: 't4' },
  ], WORDS);

  assert.deepEqual(rework, { builders: 0, reworked: 0, finishers: 1, reworkedFinishers: 1,
    planReviews: 0, reworkedPlanReviews: 0 });
});

test('lands a main-agent return without [deep] on the builder, not the finisher', () => {
  const rework = getRework([
    { ...END, time: 't1' },
    { ...NESTED_LAUNCH, toolUseId: 'toolu_r' },
    FINISHER,
    { ...NESTED_LAUNCH, callerId: undefined, description: '[standard] review the diff' },
    JUDGE_END,
    { ...JUDGE, time: 't3' },
  ], WORDS);

  assert.deepEqual(rework, { builders: 1, reworked: 1, finishers: 1, reworkedFinishers: 0,
    planReviews: 0, reworkedPlanReviews: 0 });
});

test('counts only the finishers that launched a diff-reviewer', () => {
  const rework = getRework([
    NESTED_LAUNCH,
    JUDGE_END,
    { ...JUDGE, time: 't3' },
    { ...FINISHER, time: 't4' },
    { ...NESTED_LAUNCH, toolUseId: 'toolu_h', callerId: 'g' },
    { ...JUDGE_END, agentId: 'h', toolUseId: 'toolu_h' },
    { ...JUDGE, agentId: 'h', time: 't3', verdict: 'APPROVE' },
    { ...FINISHER, agentId: 'g', time: 't4' },
    { ...FINISHER, agentId: 'p', time: 't4' },
    { ...NESTED_LAUNCH, allowed: false, toolUseId: 'toolu_q', callerId: 'q' },
    { ...FINISHER, agentId: 'q', time: 't4' },
  ], WORDS);

  assert.deepEqual(rework, { builders: 0, reworked: 0, finishers: 2, reworkedFinishers: 1,
    planReviews: 0, reworkedPlanReviews: 0 });
});

test('takes no earlier return whose second line holds no verdict word as a review', () => {
  const rework = getRework([
    { ...END, time: 't1' },
    { ...JUDGE, status: 'QUESTIONS', time: 't2', verdict: 'The' },
    { ...JUDGE, agentId: 'f', time: 't3' },
  ], WORDS);

  assert.deepEqual(rework, { builders: 1, reworked: 1, finishers: 0, reworkedFinishers: 0,
    planReviews: 0, reworkedPlanReviews: 0 });
});

test('lands a REWORK on a background builder that returns again after it', () => {
  const builderReturn: ReturnRow = {
    ...JUDGE, subject: 'delegator:builder', agentId: 'a', verdict: undefined,
  };
  const rework = getRework([
    { ...END, status: 'async_launched', time: 't0' },
    { ...builderReturn, time: 't1' },
    { ...JUDGE, time: 't2' },
    { ...builderReturn, time: 't3' },
    { ...JUDGE, agentId: 'f', time: 't4', verdict: 'APPROVE' },
  ], WORDS);

  assert.deepEqual(rework, { builders: 1, reworked: 1, finishers: 0, reworkedFinishers: 0,
    planReviews: 0, reworkedPlanReviews: 0 });
});

test('takes no afk judge of a finish item as a review of the builder', () => {
  const rework = getRework([
    { ...END, time: 't1' },
    { ...NESTED_LAUNCH, callerId: undefined, description: '[standard] judge F1' },
    JUDGE_END,
    { ...JUDGE, time: 't3', verdict: 'APPROVE' },
    { ...JUDGE, agentId: 'f', time: 't4' },
  ], WORDS);

  assert.deepEqual(rework, { builders: 1, reworked: 1, finishers: 0, reworkedFinishers: 0,
    planReviews: 0, reworkedPlanReviews: 0 });
});

test('lands a return that reaches no launch row on the builder as before', () => {
  const rework = getRework([
    { ...END, time: 't1' },
    FINISHER,
    { ...NESTED_LAUNCH, toolUseId: undefined },
    { ...JUDGE_END, toolUseId: undefined },
    { ...JUDGE, time: 't3' },
  ], WORDS);

  assert.deepEqual(rework, { builders: 1, reworked: 1, finishers: 1, reworkedFinishers: 0,
    planReviews: 0, reworkedPlanReviews: 0 });
});

test('lands a return whose launcher matches no completion on nothing', () => {
  const rework = getRework([
    { ...END, time: 't1' },
    { ...NESTED_LAUNCH, callerId: 'x' },
    JUDGE_END,
    { ...JUDGE, time: 't3' },
  ], WORDS);

  assert.deepEqual(rework, { builders: 1, reworked: 0, finishers: 0, reworkedFinishers: 0,
    planReviews: 0, reworkedPlanReviews: 0 });
});

test('lands a return whose launcher is a builder on nothing', () => {
  const rework = getRework([
    { ...END, time: 't1' },
    { ...NESTED_LAUNCH, callerId: 'a' },
    JUDGE_END,
    { ...JUDGE, time: 't3' },
  ], WORDS);

  assert.deepEqual(rework, { builders: 1, reworked: 0, finishers: 0, reworkedFinishers: 0,
    planReviews: 0, reworkedPlanReviews: 0 });
});

const PLAN_LAUNCH: LaunchRow = {
  ...NESTED_LAUNCH,
  description: '[deep] review the whole plan',
  callerId: undefined,
};

test('lands a REWORK from a whole-plan review the main agent launched on no builder', () => {
  const rework = getRework([
    { ...END, time: 't1' },
    PLAN_LAUNCH,
    JUDGE_END,
    { ...JUDGE, time: 't3' },
  ], WORDS);

  assert.deepEqual(rework, { builders: 1, reworked: 0, finishers: 0, reworkedFinishers: 0,
    planReviews: 1, reworkedPlanReviews: 1 });
});

test('counts every whole-plan review and only the sent back ones as reworked', () => {
  const rework = getRework([
    PLAN_LAUNCH,
    JUDGE_END,
    { ...JUDGE, time: 't3', verdict: 'APPROVE' },
    { ...PLAN_LAUNCH, toolUseId: 'toolu_g' },
    { ...JUDGE_END, agentId: 'g', toolUseId: 'toolu_g' },
    { ...JUDGE, agentId: 'g', time: 't3' },
  ], WORDS);

  assert.deepEqual(rework, { builders: 0, reworked: 0, finishers: 0, reworkedFinishers: 0,
    planReviews: 2, reworkedPlanReviews: 1 });
});

test('lands a REVISE from a [deep] plan-reviewer the main agent launched on no builder', () => {
  const planReviewer = { subject: 'delegator:plan-reviewer' };
  const rework = getRework([
    { ...END, time: 't1' },
    { ...PLAN_LAUNCH, ...planReviewer },
    { ...JUDGE_END, ...planReviewer },
    { ...JUDGE, ...planReviewer, time: 't3', verdict: 'REVISE' },
  ], WORDS);

  assert.deepEqual(rework, { builders: 1, reworked: 0, finishers: 0, reworkedFinishers: 0,
    planReviews: 0, reworkedPlanReviews: 0 });
});

const SUB_PLAN_BUILD: LaunchRow = {
  ...PLAN_LAUNCH,
  time: 't0',
  subject: 'delegator:builder',
  description: '[deep] SP2 build the sub-plan',
  toolUseId: 'toolu_a',
};
const SUB_PLAN_REVIEW: LaunchRow = {
  ...PLAN_LAUNCH,
  description: '[deep] SP2 review the diff',
};

test('lands a sub-plan review on the builder of the same sub-plan', () => {
  const rework = getRework([
    SUB_PLAN_BUILD,
    { ...END, toolUseId: 'toolu_a', time: 't1' },
    SUB_PLAN_REVIEW,
    JUDGE_END,
    { ...JUDGE, time: 't3' },
    { ...SUB_PLAN_BUILD, description: '[deep] SP3 build the sub-plan', toolUseId: 'toolu_c' },
    { ...END, agentId: 'c', toolUseId: 'toolu_c', time: 't4' },
    { ...SUB_PLAN_REVIEW, time: 't5', toolUseId: 'toolu_d' },
    { ...JUDGE_END, agentId: 'd', toolUseId: 'toolu_d', time: 't6' },
    { ...JUDGE, agentId: 'd', time: 't6' },
  ], WORDS);

  assert.deepEqual(rework, { builders: 2, reworked: 1, finishers: 0, reworkedFinishers: 0,
    planReviews: 0, reworkedPlanReviews: 0 });
});

test('counts the whole review of a deep sub-plan as a plan review', () => {
  const rework = getRework([
    { ...END, time: 't1' },
    { ...PLAN_LAUNCH, subject: 'delegator:finisher', description: '[deep] SP2 S1 finish',
      toolUseId: 'toolu_f' },
    { ...FINISHER, toolUseId: 'toolu_f' },
    SUB_PLAN_REVIEW,
    JUDGE_END,
    { ...JUDGE, time: 't3' },
  ], WORDS);

  assert.deepEqual(rework, { builders: 1, reworked: 0, finishers: 0, reworkedFinishers: 0,
    planReviews: 1, reworkedPlanReviews: 1 });
});

test('counts the review of a quick sub-plan as no plan review', () => {
  const rework = getRework([
    { ...END, time: 't1' },
    SUB_PLAN_REVIEW,
    JUDGE_END,
    { ...JUDGE, time: 't3' },
  ], WORDS);

  assert.deepEqual(rework, { builders: 1, reworked: 0, finishers: 0, reworkedFinishers: 0,
    planReviews: 0, reworkedPlanReviews: 0 });
});

test('counts no finisher launched after a sub-plan review', () => {
  const rework = getRework([
    { ...END, time: 't1' },
    SUB_PLAN_REVIEW,
    JUDGE_END,
    { ...JUDGE, time: 't3' },
    { ...PLAN_LAUNCH, time: 't4', subject: 'delegator:finisher',
      description: '[deep] SP2 S1 finish', toolUseId: 'toolu_f' },
  ], WORDS);

  assert.deepEqual(rework, { builders: 1, reworked: 0, finishers: 0, reworkedFinishers: 0,
    planReviews: 0, reworkedPlanReviews: 0 });
});

test('matches a sub-plan review only with launches after the latest master plan review', () => {
  const earlierReview: LaunchRow = { ...SUB_PLAN_REVIEW, time: 't1', toolUseId: 'toolu_o' };
  const masterReview: LaunchRow = {
    ...PLAN_LAUNCH,
    time: 't2',
    subject: 'delegator:plan-reviewer',
    description: '[deep] review the second master plan',
    toolUseId: 'toolu_m',
  };
  const review = [
    { ...SUB_PLAN_REVIEW, time: 't4' },
    { ...JUDGE_END, time: 't5' },
    { ...JUDGE, time: 't5' },
  ];
  const afterBuild = getRework([
    SUB_PLAN_BUILD,
    { ...END, agentId: 'c', toolUseId: 'toolu_a', time: 't1' },
    earlierReview,
    masterReview,
    ...review,
  ], WORDS);
  const afterFinish = getRework([
    { ...SUB_PLAN_BUILD, subject: 'delegator:finisher', description: '[deep] SP2 S1 finish' },
    earlierReview,
    masterReview,
    ...review,
  ], WORDS);

  assert.deepEqual([afterBuild, afterFinish], [
    { builders: 1, reworked: 0, finishers: 0, reworkedFinishers: 0,
      planReviews: 0, reworkedPlanReviews: 0 },
    { builders: 0, reworked: 0, finishers: 0, reworkedFinishers: 0,
      planReviews: 0, reworkedPlanReviews: 0 },
  ]);
});

test('matches a sub-plan review with launches after the latest master plan review', () => {
  const masterReview: LaunchRow = {
    ...PLAN_LAUNCH,
    time: 't0',
    subject: 'delegator:plan-reviewer',
    description: '[deep] review the master plan',
    toolUseId: 'toolu_m',
  };
  const review = [SUB_PLAN_REVIEW, JUDGE_END, { ...JUDGE, time: 't3' }];
  const afterBuild = getRework([
    masterReview,
    { ...SUB_PLAN_BUILD, time: 't1' },
    { ...END, agentId: 'c', toolUseId: 'toolu_a', time: 't1' },
    ...review,
  ], WORDS);
  const afterFinish = getRework([
    masterReview,
    { ...SUB_PLAN_BUILD, time: 't1', subject: 'delegator:finisher',
      description: '[deep] SP2 S1 finish' },
    ...review,
  ], WORDS);

  assert.deepEqual([afterBuild, afterFinish], [
    { builders: 1, reworked: 1, finishers: 0, reworkedFinishers: 0,
      planReviews: 0, reworkedPlanReviews: 0 },
    { builders: 0, reworked: 0, finishers: 0, reworkedFinishers: 0,
      planReviews: 1, reworkedPlanReviews: 1 },
  ]);
});

const MASTER_REVIEW: LaunchRow = {
  ...PLAN_LAUNCH,
  subject: 'delegator:plan-reviewer',
  description: '[deep] review the master plan',
  toolUseId: 'toolu_m',
};

test('keeps a running sub-plan builder in range after a second master plan review', () => {
  const rework = getRework([
    { ...MASTER_REVIEW, time: 't0' },
    { ...SUB_PLAN_BUILD, time: 't1' },
    { ...END, toolUseId: 'toolu_a', time: 't2' },
    { ...MASTER_REVIEW, time: 't3', toolUseId: 'toolu_n' },
    { ...SUB_PLAN_REVIEW, time: 't4' },
    { ...JUDGE_END, time: 't5' },
    { ...JUDGE, time: 't5' },
  ], WORDS);

  assert.deepEqual(rework, { builders: 1, reworked: 1, finishers: 0, reworkedFinishers: 0,
    planReviews: 0, reworkedPlanReviews: 0 });
});

test('starts a new range at a master plan review after the sub-plan review', () => {
  const earlier = [
    SUB_PLAN_BUILD,
    { ...END, toolUseId: 'toolu_a', time: 't1' },
    { ...SUB_PLAN_REVIEW, time: 't2', toolUseId: 'toolu_o' },
    { ...JUDGE_END, agentId: 'o', toolUseId: 'toolu_o', time: 't2' },
    { ...JUDGE, agentId: 'o', time: 't2', verdict: 'APPROVE' },
    { ...MASTER_REVIEW, time: 't3' },
  ];
  const review = [
    { ...MASTER_REVIEW, time: 't6', toolUseId: 'toolu_n' },
    { ...SUB_PLAN_REVIEW, time: 't7', toolUseId: 'toolu_d' },
    { ...JUDGE_END, agentId: 'd', toolUseId: 'toolu_d', time: 't8' },
    { ...JUDGE, agentId: 'd', time: 't8' },
  ];
  const withBuilder = getRework([
    ...earlier,
    { ...SUB_PLAN_BUILD, time: 't4', toolUseId: 'toolu_c' },
    { ...END, agentId: 'c', toolUseId: 'toolu_c', time: 't5' },
    ...review,
  ], WORDS);
  const withoutBuilder = getRework([...earlier, ...review], WORDS);

  assert.deepEqual([withBuilder, withoutBuilder], [
    { builders: 2, reworked: 1, finishers: 0, reworkedFinishers: 0,
      planReviews: 0, reworkedPlanReviews: 0 },
    { builders: 1, reworked: 0, finishers: 0, reworkedFinishers: 0,
      planReviews: 0, reworkedPlanReviews: 0 },
  ]);
});

test('keeps a sub-plan in range after its sent back review and a master plan review', () => {
  const rework = getRework([
    { ...MASTER_REVIEW, time: 't0' },
    { ...SUB_PLAN_BUILD, time: 't1' },
    { ...END, toolUseId: 'toolu_a', time: 't2' },
    { ...SUB_PLAN_REVIEW, time: 't3' },
    { ...JUDGE_END, time: 't4' },
    { ...JUDGE, time: 't4' },
    { ...SUB_PLAN_BUILD, time: 't5', toolUseId: 'toolu_c' },
    { ...END, agentId: 'c', toolUseId: 'toolu_c', time: 't6' },
    { ...MASTER_REVIEW, time: 't7', toolUseId: 'toolu_n' },
    { ...SUB_PLAN_REVIEW, time: 't8', toolUseId: 'toolu_d' },
    { ...JUDGE_END, agentId: 'd', toolUseId: 'toolu_d', time: 't9' },
    { ...JUDGE, agentId: 'd', time: 't9' },
  ], WORDS);

  assert.deepEqual(rework, { builders: 2, reworked: 2, finishers: 0, reworkedFinishers: 0,
    planReviews: 0, reworkedPlanReviews: 0 });
});
