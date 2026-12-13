import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  type AgentStats,
  getAgentStats,
} from '../../../../../hooks/claude/orchestra/report/get-agent-stats.ts';
import type { EndRow, ResumeRow } from '../../../../../hooks/claude/orchestra/record-agent-row.ts';
import {
  getFindings,
  GO,
  type Measured,
  REVISE,
} from '../../../../../hooks/claude/orchestra/report/get-findings.ts';
import { readShippedWords } from '../read-shipped-words.ts';

const WORDS = readShippedWords();

const SILENT_END: EndRow = {
  time: 't',
  hook: 'end',
  sessionId: 's',
  subject: 'orchestra:builder',
  promptId: undefined,
  toolUseId: undefined,
  agentId: 'a',
  status: 'async_launched',
  model: undefined,
  outputFile: undefined,
  durationMs: undefined,
  tokens: undefined,
  toolUses: undefined,
  word: undefined,
  length: undefined,
  capped: false,
};
const RESUME: ResumeRow = {
  time: 't',
  hook: 'resume',
  sessionId: 's',
  agentId: 'a',
  toolUseId: 'toolu_1',
};
const BUILDER: AgentStats = {
  agent: 'orchestra:builder',
  launches: 40,
  refused: 0,
  completed: 40,
  capped: 14,
  noReturn: 0,
  returns: 40,
  sentBack: 2,
  contractWords: 40,
  verdicts: {},
  durationMedianMs: undefined,
  tokensMedian: undefined,
  toolUsesMedian: undefined,
};
const PLAN_REVIEWER: AgentStats = {
  ...BUILDER,
  agent: 'orchestra:plan-reviewer',
  completed: 0,
  capped: 0,
  returns: 25,
  contractWords: 25,
  verdicts: { GO: 24, REVISE: 1 },
};
const MEASURED: Measured = {
  stats: [BUILDER, PLAN_REVIEWER],
  rework: {
    builders: 40, reworked: 10, finishers: 0, reworkedFinishers: 0,
    planReviews: 0, reworkedPlanReviews: 0, reworkedUntied: 0,
  },
  sessions: 31,
  bugHunt: 'off',
};

function getState(rule: string, agent: string) {
  return getFindings(MEASURED).find((finding) => finding.rule === rule && finding.agent === agent)
    ?.state;
}

test('acts on a cap-stop rate over 30 percent and accepts a sent-back rate under 50', () => {
  const states = [
    getState('cap-stop rate', 'orchestra:builder'),
    getState('sent-back rate', 'orchestra:builder'),
  ];

  assert.deepEqual(states, ['act', 'ok']);
});

test('waits while the sample is under 20', () => {
  const stats = [{ ...BUILDER, completed: 19, capped: 19 }];
  const [finding] = getFindings({ ...MEASURED, stats });

  assert.deepEqual([finding?.rule, finding?.state, finding?.n], ['cap-stop rate', 'wait', 19]);
});

test('counts launches that ended without a return with the capped ones', () => {
  const stats = [{ ...BUILDER, completed: 12, capped: 0, noReturn: 8 }];
  const [finding] = getFindings({ ...MEASURED, stats });

  assert.deepEqual([finding?.value, finding?.state], ['8 of 20, 40 percent', 'act']);
});

test('acts on a plan-reviewer GO rate over 90 percent and only for the plan-reviewer', () => {
  const findings = getFindings(MEASURED).filter((finding) => finding.rule === 'GO rate');

  assert.deepEqual(findings.map((finding) => [finding.agent, finding.state]), [
    ['orchestra:plan-reviewer', 'act'],
  ]);
});

test('reads rework after builder from the rework counts', () => {
  const finding = getFindings(MEASURED).find((entry) => entry.rule === 'rework after builder');

  assert.deepEqual([finding?.value, finding?.state], ['10 of 40, 25 percent', 'ok']);
});

test('names every agent type of the roster never launched, acting only after 30 sessions', () => {
  const unused = getFindings(MEASURED).filter((finding) => finding.rule === 'unused agent type');
  const early = getFindings({ ...MEASURED, sessions: 29 })
    .filter((finding) => finding.rule === 'unused agent type');

  assert.deepEqual(unused.map((finding) => finding.agent), [
    'orchestra:diff-reviewer',
    'orchestra:finisher',
    'orchestra:mcp-operator',
    'orchestra:plan-writer',
    'orchestra:reader',
    'orchestra:runner',
    'orchestra:web-researcher',
  ]);
  assert.deepEqual([unused[0]?.state, early[0]?.state], ['act', 'wait']);
});

test('names a bug-hunter never launched unused only while the bug hunt is on', () => {
  const namesBugHunter = (measured: Measured) => getFindings(measured).some(
    (finding) => finding.rule === 'unused agent type' && finding.agent === 'orchestra:bug-hunter',
  );

  assert.deepEqual(
    [namesBugHunter(MEASURED), namesBugHunter({ ...MEASURED, bugHunt: 'on' })],
    [false, true],
  );
});

test('names no research-writer unused, even while the bug hunt is on', () => {
  const unusedAgents = getFindings({ ...MEASURED, bugHunt: 'on' })
    .filter((finding) => finding.rule === 'unused agent type')
    .map((finding) => finding.agent);

  assert.equal(unusedAgents.includes('orchestra:research-writer'), false);
});

test('applies the rate rules to agent types of the roster only, not to a refused launch', () => {
  const explore = { ...BUILDER, agent: 'Explore', launches: 0, refused: 1, completed: 0,
    capped: 0, returns: 0, sentBack: 0, contractWords: 0 };
  const findings = getFindings({ ...MEASURED, stats: [explore, BUILDER] });
  const agents = new Set(findings.filter((finding) => finding.rule === 'cap-stop rate')
    .map((finding) => finding.agent));

  assert.deepEqual([...agents], ['orchestra:builder']);
});

test('reads a resumed launch without a return as 1 of 1 in the cap-stop rate', () => {
  const stats = getAgentStats([SILENT_END, RESUME], WORDS);
  const finding = getFindings({ ...MEASURED, stats })
    .find((entry) => entry.rule === 'cap-stop rate');

  assert.equal(finding?.value, '1 of 1, 100 percent');
});

test('reads rework after finisher right after rework after builder', () => {
  const findings = getFindings({
    ...MEASURED,
    rework: { ...MEASURED.rework, finishers: 30, reworkedFinishers: 18 },
  });
  const index = findings.findIndex((finding) => finding.rule === 'rework after builder');

  assert.deepEqual(findings[index + 1], {
    rule: 'rework after finisher',
    agent: 'orchestra:finisher',
    value: '18 of 30, 60 percent',
    n: 30,
    threshold: 'over 50 percent at n 20: narrow the slices of the plan',
    state: 'act',
  });
});

test('weighs only verdict words return-words.json holds', () => {
  assert.deepEqual([GO, REVISE].filter((word) => !WORDS.verdicts.includes(word)), []);
});

test('reads rework after plan right after rework after finisher', () => {
  const findings = getFindings({
    ...MEASURED,
    rework: { ...MEASURED.rework, planReviews: 4, reworkedPlanReviews: 1 },
  });
  const index = findings.findIndex((finding) => finding.rule === 'rework after finisher');

  assert.deepEqual(findings[index + 1], {
    rule: 'rework after plan',
    agent: 'orchestra:diff-reviewer',
    value: '1 of 4, 25 percent',
    n: 4,
    threshold: 'over 50 percent at n 20: check how the slices fit together in the plan',
    state: 'wait',
  });
});

test('reads the REWORKs tied to no agent right after rework after plan', () => {
  const findings = getFindings({ ...MEASURED, rework: { ...MEASURED.rework, reworkedUntied: 3 } });
  const index = findings.findIndex((finding) => finding.rule === 'rework after plan');

  assert.deepEqual(findings[index + 1], {
    rule: 'rework tied to no agent',
    agent: '-',
    value: '3 sent back',
    n: 3,
    threshold: 'none: the record ties these reviews to no agent',
    state: 'ok',
  });
});
