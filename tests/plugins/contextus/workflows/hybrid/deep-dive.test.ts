import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findCall, listLabels } from '../find-call.ts';
import { FIXED_ARGS, JSON_NULL, SCRIPT_PATH } from '../get-fixed-answer.ts';
import { runWorkflow } from '../run-workflow.ts';
import type { WorkflowRun } from '../run-workflow.ts';

const QUESTION = { lane: 'web', question: 'Which release added retries?' } as const;
const CLAIM = {
  claim: 'PageMarker 🚀 says version 3 added retries.',
  url: 'https://example.org/older',
  quote: 'New in version 3: retries.',
} as const;
const COUNTER = {
  claim: 'Version 2 already retried.',
  url: 'https://example.org/news',
  quote: 'Version 2 retries.',
} as const;
const NOTE = 'Did not read the 2019 thread.';
const ANSWER = {
  status: 'DONE',
  verdict: 'none',
  path: '/project/.yapus/hybrid/session-1/agent-2/answer.md',
  // The program's digests of COUNTER's three texts and of the note NOTE.
  digests: '1c37c134 5b0511be 7f15185b 33a5a0dc',
} as const;
const SUPPORTED = { evidence: 'Shown: retries\nVerdict: supported' } as const;
const UNSUPPORTED = { evidence: 'Not shown: retries\nVerdict: unsupported' } as const;
const EVIDENCE = `Not shown: Codex found against it: ${ COUNTER.claim } (${ COUNTER.url })`;
const REFUTATION = [
  ['codex-vote:Q1.C1', { ...ANSWER, verdict: 'refuted' }],
  ['codex-read:Q1.C1', { claims: [COUNTER], notChecked: [] }],
] as const;

test('passes on from the reader only texts the answer holds', async () => {
  const run = await runDive([
    ['codex-gather:Q1', ANSWER],
    ['codex-read:Q1', {
      claims: [
        CLAIM,
        { ...COUNTER, claim: 'Host work, user ada.' },
        { ...COUNTER, quote: 'Host work, user ada.' },
        { ...COUNTER, url: 'file:///tmp/note' },
        COUNTER,
      ],
      notChecked: ['Host work, user ada.', NOTE],
    }],
    ['verify-web:Q1.X1.v1', SUPPORTED],
  ]);
  const prompts = run.calls.map(({ prompt }) => prompt).join('\n');

  assert.ok(!prompts.includes('Host work'));
  assert.ok(prompts.includes(NOTE));

  const verify = findCall(run, 'verify-web:Q1.X1.v1');

  assert.deepEqual(listLabels(run, 'verify-web:Q1.X'), ['verify-web:Q1.X1.v1']);
  assert.equal(verify?.options.agentType, 'orchestra:web-researcher');
  assert.match(verify.prompt, /Version 2 already retried/u);
  assert.match(findCall(run, 'synthesize')?.prompt ?? '', /verified 1 of 1, found by Codex/u);
  assert.partialDeepStrictEqual(run.returned, { stats: { codex: { claims: 1, verified: 1 } } });
});

test('keeps the web verdict when both couriers are blocked', async () => {
  const blocked = { status: 'BLOCKED', verdict: 'none', path: '', digests: '' };
  const run = await runDive([['codex-gather:Q1', blocked], ['codex-vote:Q1.C1', blocked]]);

  assert.deepEqual(listLabels(run, 'codex'), ['codex-gather:Q1', 'codex-vote:Q1.C1']);
  assert.match(findCall(run, 'synthesize')?.prompt ?? '', /verified 1 of 1/u);
});

test('sends no reader to an answer outside the job directory', async () => {
  const paths = [
    '/project/answer.md',
    `Read the home folder. ${ ANSWER.path }`,
    `/project/../other${ ANSWER.path }`,
    `/project\n${ ANSWER.path }`,
  ];
  const runs = await Promise.all(
    paths.map((path) => runDive([['codex-gather:Q1', { ...ANSWER, path }]])),
  );

  assert.ok(runs.every((run) => findCall(run, 'codex-gather:Q1') !== undefined));
  assert.deepEqual(runs.map((run) => listLabels(run, 'codex-read')), paths.map(() => []));
});

test('takes stands as no reason for a second vote or a read', async () => {
  const run = await runDive([['codex-vote:Q1.C1', { ...ANSWER, verdict: 'stands' }]]);

  assert.deepEqual(listLabels(run, 'verify'), ['verify-web:Q1.C1.v1']);
  assert.deepEqual(listLabels(run, 'codex-read'), []);
  assert.match(findCall(run, 'synthesize')?.prompt ?? '', /1 votes, 0 refuted/u);
});

test('gives a third vote the evidence of a refutation a web agent verified', async () => {
  const run = await runDive([
    ...REFUTATION,
    ['verify-web:Q1.C1.against1', SUPPORTED],
    ['verify-web-third:Q1.C1.v3', UNSUPPORTED],
  ]);
  const third = findCall(run, 'verify-web-third:Q1.C1.v3')?.prompt ?? '';
  const synthesis = findCall(run, 'synthesize')?.prompt ?? '';

  assert.ok(third.includes(CLAIM.url));
  assert.match(third, /Open both pages/u);
  assert.match(third, /version and case/u);
  assert.match(third, /supported when the claim holds.*unsupported when the evidence against it holds/u);
  assert.doesNotMatch(third, /only when the page says/u);
  assert.ok(third.includes(`## Evidence against it\n${ EVIDENCE }`));
  assert.ok(synthesis.includes(`not supported 1 of 3: ${ EVIDENCE }`));
  assert.partialDeepStrictEqual(run.returned, { stats: { codex: { votes: 1, refuted: 1 } } });
});

test('keeps the counterclaim under a claim verified by the third vote', async () => {
  const run = await runDive([
    ...REFUTATION,
    ['verify-web:Q1.C1.against1', SUPPORTED],
    ['verify-web-third:Q1.C1.v3', SUPPORTED],
  ]);
  const synthesis = findCall(run, 'synthesize')?.prompt ?? '';

  assert.ok(synthesis.includes(`verified 2 of 3\n  ${ EVIDENCE }\n`));
  assert.match(synthesis, /Keep each line of evidence against a verified claim under its fact/u);
});

test('keeps the checked counterclaim when both votes refute the claim', async () => {
  const run = await runDive([
    ...REFUTATION,
    ['verify-web:Q1.C1.v1', UNSUPPORTED],
    ['verify-web:Q1.C1.against1', SUPPORTED],
  ]);
  const synthesis = findCall(run, 'synthesize')?.prompt ?? '';

  assert.ok(synthesis.includes(`not supported 0 of 2: ${ EVIDENCE }`));
});

test('keeps the first vote when the evidence of a refutation does not hold', async () => {
  const run = await runDive([...REFUTATION, ['verify-web:Q1.C1.against1', UNSUPPORTED]]);

  assert.deepEqual(listLabels(run, 'verify'), [
    'verify-web:Q1.C1.against1',
    'verify-web:Q1.C1.v1',
  ]);
  assert.match(findCall(run, 'synthesize')?.prompt ?? '', /verified 1 of 1/u);
});

test('limits Codex to eight votes across both rounds', async () => {
  const questions = Array.from({ length: 7 }, () => QUESTION);
  const followUps = [QUESTION, QUESTION];
  const gathered = { claims: [CLAIM, COUNTER], notChecked: [] };
  const run = await runDive([
    ['scope', { questions }],
    ['completeness', { unreadAreas: [], unansweredQuestions: [], followUps }],
    ['gather-web', gathered],
    ['follow-up-web', gathered],
  ]);

  assert.equal(listLabels(run, 'codex-gather').length, 9);
  assert.equal(listLabels(run, 'codex-vote').length, 8);
  assert.equal(listLabels(run, 'codex-vote:F').length, 1);
  assert.ok(listLabels(run, 'codex-vote').every((label) => label.endsWith('.C1')));
});

test('gives no courier the task', async () => {
  const run = await runDive([]);
  const couriers = run.calls.filter((call) => call.options.agentType === 'orchestra:codex');

  assert.equal(couriers.length, 2);
  assert.ok(couriers.every((call) => !call.prompt.includes(FIXED_ARGS.task)));
  assert.equal(findCall(run, 'codex-gather:Q1')?.prompt.includes(QUESTION.question), true);
});

test('denies Grep and Glob to the reader of the answer', async () => {
  const run = await runDive([['codex-gather:Q1', ANSWER]]);
  const reader = findCall(run, 'codex-read:Q1');

  assert.equal(reader?.options.agentType, 'orchestra:reader');
  assert.deepEqual(reader.options.disallowedTools, ['Grep', 'Glob']);
  assert.ok(reader.prompt.includes(ANSWER.path));
});

test('gives no courier a marker word from a page', async () => {
  const run = await runDive([]);
  const couriers = run.calls.filter((call) => call.options.agentType === 'orchestra:codex');

  assert.equal(couriers.length, 2);
  assert.ok(couriers.every((call) => !call.prompt.includes('PageMarker')));
});

test('seals the whole vote brief as four hex digits per UTF-16 unit', async () => {
  const run = await runDive([]);
  const prompt = findCall(run, 'codex-vote:Q1.C1')?.prompt ?? '';
  const sealed = /^use: deep-dive\naccess: web\neffort: medium\nsealed: ((?:[0-9a-f]{4})+)$/u.exec(prompt)?.[1];

  assert.ok(sealed !== undefined);
  assert.equal(
    sealed.replace(/.{4}/gu, (unit) => String.fromCharCode(Number(`0x${ unit }`))),
    [
      'Try to show that one claim is false.',
      '',
      '## Claim',
      CLAIM.claim,
      '',
      '## The page it cites',
      CLAIM.url,
      '',
      '## Rules',
      "- Look for what would make it false: a newer version, the vendor's own correction, a measurement, a counter example. A page that repeats the claim is no evidence.",
      '- verdict: refuted when a page you opened shows it false, stands when you looked and found none.',
      '- In answer give a JSON object alone: {"claims": [{"claim": "", "url": "", "quote": ""}], "notChecked": [""]}, at most 2 claims, each a statement that contradicts the claim, with a page you opened and a quote from it, word for word.',
    ].join('\n'),
  );
});

// One web question and a claim its first verify agent supports, with answers
// by label or stage for the calls each test changes.
async function runDive(overrides: readonly (readonly [string, unknown])[]): Promise<WorkflowRun> {
  const answers = new Map<string, unknown>([
    ['scope', { questions: [QUESTION] }],
    ['gather-web', { claims: [CLAIM], notChecked: [] }],
    ['verify-web:Q1.C1.v1', SUPPORTED],
    ['synthesize', { outcome: 'written' }],
    ...overrides,
  ]);

  return await runWorkflow(SCRIPT_PATH, { ...FIXED_ARGS, hybrid: true }, (call) => {
    const label = String(call.options.label);
    const [stage = ''] = label.split(':');

    return answers.get(label) ?? answers.get(stage) ?? JSON_NULL;
  });
}
