import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { isRecord } from '../../../../../hooks/shared/is-record.ts';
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
const UNOPENED = { evidence: 'Not shown: page unavailable\nVerdict: unopened' } as const;
const EVIDENCE = `Not shown: Codex found against it: ${ COUNTER.claim } (${ COUNTER.url })`;
const REFUTED = { ...ANSWER, verdict: 'refuted' } as const;
const REFUTATION = [
  ['codex-vote:Q1.C1', REFUTED],
  ['codex-read:Q1.C1', { claims: [COUNTER], notChecked: [] }],
] as const;
const CHALLENGE = [
  ...REFUTATION,
  ['verify-web:Q1.C1.against1', SUPPORTED],
] as const;
const TWO_SUPPORTING_VOTES = [
  ...CHALLENGE,
  ['verify-web:Q1.C1.v1', UNOPENED],
  ['verify-web:Q1.C1.v2', SUPPORTED],
  ['verify-web-third:Q1.C1.v3', SUPPORTED],
] as const;
const COMPARISON = 'verify-web-third:Q1.C1.against.v3';
const PATCH = {
  claim: 'The patch added retries in version 1.',
  url: 'https://example.org/patch',
  quote: 'Retries added.',
} as const;
const TWO_COUNTERS = [
  ...CHALLENGE,
  ['codex-vote:Q1.C1', { ...REFUTED, digests: `${ ANSWER.digests } 7cd67b10 257384d1 7dfbdfef` }],
  ['codex-read:Q1.C1', { claims: [COUNTER, PATCH], notChecked: [] }],
  ['verify-web:Q1.C1.against2', SUPPORTED],
] as const;

test('drops only the question that Codex answers during completeness', async () => {
  const gather = Promise.withResolvers<typeof ANSWER>();
  const other = 'How many attempts are made?';
  const run = await runDive([
    ['gather-web', { claims: [], notChecked: [] }],
    ['codex-gather:Q1', gather.promise],
    ['codex-read:Q1', { claims: [COUNTER], notChecked: [] }],
    ['verify-web:Q1.X1.v1', SUPPORTED],
    ['completeness', setImmediate({
      unreadAreas: [],
      unansweredQuestions: [QUESTION.question, other],
      followUps: [],
    })],
  ], (label) => {
    if (label === 'completeness') {
      gather.resolve(ANSWER);
    }
  });
  const synthesis = findCall(run, 'synthesize')?.prompt ?? '';

  assert.match(findCall(run, 'completeness')?.prompt ?? '', /0 claims, 0 verified/u);
  assert.ok(synthesis.includes(
    `${ COUNTER.claim } | <${ COUNTER.url }> | verified 1 of 1, found by Codex`,
  ));
  assert.ok(!synthesis.includes(`- Unanswered: ${ QUESTION.question }`));
  assert.ok(synthesis.includes(`- Unanswered: ${ other }`));
});

test('revises a verified claim when the refutation arrives during completeness', async () => {
  const run = await refuteDuring('completeness');
  const synthesis = findCall(run, 'synthesize')?.prompt ?? '';

  assert.match(findCall(run, 'completeness')?.prompt ?? '', /1 claims, 1 verified/u);
  assert.ok(synthesis.includes(`not supported 0 of 1: Not shown: retries\n  ${ EVIDENCE }`));
  assert.partialDeepStrictEqual(run.returned, {
    stats: { verified: { web: 0 }, notSupported: { web: 1 }, codex: { refuted: 1, late: 0 } },
  });
});

test('lists a question as unanswered when its only answer is refuted later', async () => {
  const synthesis = findCall(await refuteDuring('completeness'), 'synthesize')?.prompt ?? '';

  assert.ok(synthesis.includes(
    `## Unmeasured\n\n- Unanswered: ${ QUESTION.question } (what answered it was refuted later)\n`,
  ));
});

test('drops an answered question that completeness copied with other spaces', async () => {
  const run = await runDive([
    ['scope', { questions: [{ ...QUESTION, question: 'Which release  added retries?' }] }],
    ['completeness', { unreadAreas: [], unansweredQuestions: [QUESTION.question], followUps: [] }],
  ]);

  assert.doesNotMatch(findCall(run, 'synthesize')?.prompt ?? '', /- Unanswered:/u);
});

test('asks for the write and no resume when the writer returns nothing', async () => {
  const { returned } = await runDive([['synthesize', JSON_NULL]]);

  assert.ok(isRecord(returned));
  assert.match(String(returned.error), /write the returned content to the returned researchPath/u);
  assert.match(String(returned.content), /verified 1 of 1/u);
});

test('ignores a refutation that arrives during synthesis', async () => {
  const run = await refuteDuring('synthesize');
  const synthesis = findCall(run, 'synthesize')?.prompt ?? '';

  assert.match(synthesis, /verified 1 of 1/u);
  assert.match(synthesis, /- Codex: .*1 late/u);
  assert.deepEqual(listLabels(run, 'codex-read'), []);
  assert.partialDeepStrictEqual(run.returned, {
    stats: { verified: { web: 1 }, codex: { votes: 0, refuted: 0, late: 1 } },
  });
});

test('queues the follow-up vote behind gathers from both rounds', async () => {
  const run = await runDive([
    ['codex-gather', Promise.withResolvers<never>().promise],
    ['completeness', { unreadAreas: [], unansweredQuestions: [], followUps: [QUESTION] }],
    ['follow-up-web', { claims: [CLAIM], notChecked: [] }],
    ['verify-web:F1.C1.v1', SUPPORTED],
  ]);

  assert.match(findCall(run, 'completeness')?.prompt ?? '', /1 claims, 1 verified/u);
  assert.deepEqual(listLabels(run, 'codex-vote'), ['codex-vote:Q1.C1']);
  assert.match(findCall(run, 'synthesize')?.prompt ?? '', /- Codex: .*3 late/u);
  assert.partialDeepStrictEqual(run.returned, {
    stats: { verified: { web: 2 }, codex: { claims: 0, late: 3 } },
  });
});

test('starts couriers after their gathers and reuses a place during a read', async () => {
  const pending = Promise.withResolvers<never>().promise;
  const run = await runDive([
    ['scope', { questions: [QUESTION, QUESTION, QUESTION] }],
    ['gather-web', { claims: [], notChecked: [] }],
    ['codex-gather', pending],
    ['codex-gather:Q2', setImmediate(ANSWER)],
    ['codex-read', pending],
    ['completeness', setImmediate(JSON_NULL)],
  ]);
  const calls = run.calls.map(({ options }) => options.label);

  assert.ok(calls.indexOf('gather-web:Q1') < calls.indexOf('codex-gather:Q1'));
  assert.ok(calls.indexOf('gather-web:Q2') < calls.indexOf('codex-gather:Q2'));
  assert.ok(calls.indexOf('gather-web:Q3') < calls.indexOf('codex-gather:Q3'));
  assert.ok(calls.indexOf('completeness') < calls.indexOf('codex-gather:Q3'));
  assert.ok(findCall(run, 'codex-read:Q2') !== undefined);
});

test('leaves couriers queued when both places free up during synthesis', async () => {
  const run = await runDive([
    ['scope', { questions: [QUESTION, QUESTION, QUESTION] }],
    ['codex-gather', setImmediate(JSON_NULL)],
    ['synthesize', setImmediate({ outcome: 'written' })],
  ]);

  assert.deepEqual(listLabels(run, 'codex'), ['codex-gather:Q1', 'codex-gather:Q2']);
  assert.partialDeepStrictEqual(run.returned, { stats: { codex: { late: 6 } } });
});

test('reserves at most eight votes even when all of them wait behind gathers', async () => {
  const questions = Array.from({ length: 9 }, () => QUESTION);
  const run = await runDive([
    ['scope', { questions }],
    ['codex-gather', Promise.withResolvers<never>().promise],
  ]);

  assert.deepEqual(listLabels(run, 'codex-vote'), []);
  assert.partialDeepStrictEqual(run.returned, { stats: { codex: { late: 17 } } });
});

test('keeps the first verification even if the Codex vote never returns', async () => {
  const run = await runDive([['codex-vote', Promise.withResolvers<never>().promise]]);

  assert.deepEqual(listLabels(run, 'verify'), ['verify-web:Q1.C1.v1']);
  assert.match(findCall(run, 'synthesize')?.prompt ?? '', /verified 1 of 1/u);
  assert.partialDeepStrictEqual(run.returned, { stats: { codex: { votes: 0, late: 1 } } });
});

test('counts a pending claim and a pending comparison once each', async () => {
  const pending = Promise.withResolvers<never>().promise;
  const run = await runDive([
    ['codex-gather:Q1', ANSWER],
    ['codex-read:Q1', { claims: [COUNTER], notChecked: [NOTE] }],
    ['verify-web:Q1.X1.v1', pending],
    ...CHALLENGE,
    [COMPARISON, pending],
    ['completeness', setImmediate(JSON_NULL)],
  ]);
  const synthesis = findCall(run, 'synthesize')?.prompt ?? '';

  assert.ok(findCall(run, 'verify-web:Q1.X1.v1') !== undefined);
  assert.ok(findCall(run, COMPARISON) !== undefined);
  assert.ok(synthesis.includes(`verified 1 of 1\n  ${ EVIDENCE }`));
  assert.match(synthesis, /- Codex: .*2 late/u);
  assert.ok(!synthesis.includes(NOTE));
  assert.partialDeepStrictEqual(run.returned, {
    stats: { codex: { claims: 0, votes: 0, refuted: 0, late: 2 } },
  });
});

test('keeps five claims in order when check one finishes fifth and six never ends', async () => {
  const claims = ['A', 'B', 'C', 'D', 'E', 'F'].map((claim) => ({ ...COUNTER, claim }));
  const digests = `${ ANSWER.digests } c40bf6cc c70bfb85 c60bf9f2 c10bf213 c00bf080 c30bf539`;
  const run = await runDive([
    ['codex-gather:Q1', { ...ANSWER, digests }],
    ['codex-read:Q1', { claims, notChecked: [] }],
    ['verify-web', SUPPORTED],
    ['verify-web:Q1.X1.v1', setImmediate(SUPPORTED)],
    ['verify-web:Q1.X6.v1', Promise.withResolvers<never>().promise],
    ['completeness', setImmediate(JSON_NULL)],
  ]);
  const synthesis = findCall(run, 'synthesize')?.prompt ?? '';

  assert.ok(findCall(run, 'verify-web:Q1.X6.v1') !== undefined);
  assert.deepEqual(synthesis.match(/^- [A-F] (?=\| .*found by Codex)/gmu), [
    '- A ', '- B ', '- C ', '- D ', '- E ',
  ]);
  assert.match(synthesis, /- Codex: 5 claims, 5 verified.*1 late \(answers and claims not taken\)/u);
  assert.partialDeepStrictEqual(run.returned, {
    stats: { verified: { web: 6 }, codex: { claims: 5, verified: 5, late: 1 } },
  });
});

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

test('gives the comparison the evidence of a refutation a web agent verified', async () => {
  const run = await runDive([
    ...CHALLENGE,
    ['completeness', setImmediate(JSON_NULL)],
    [COMPARISON, UNSUPPORTED],
  ]);
  const third = findCall(run, COMPARISON)?.prompt ?? '';
  const synthesis = findCall(run, 'synthesize')?.prompt ?? '';

  assert.ok(third.includes(CLAIM.url));
  assert.match(third, /Open every cited page/u);
  assert.match(third, /version and case/u);
  assert.match(third, /supported when the claim holds.*unsupported when the evidence against it holds/u);
  assert.doesNotMatch(third, /only when the page says/u);
  assert.ok(third.includes(`## Evidence against it\n${ EVIDENCE }`));
  assert.ok(synthesis.includes(`not supported 0 of 1: Not shown: retries\n  ${ EVIDENCE }`));
  assert.partialDeepStrictEqual(run.returned, {
    stats: { codex: { votes: 1, refuted: 1, counterclaims: 1 } },
  });
});

test('shortens a refutation and notes but keeps the full Codex counterclaim', async () => {
  const long = 'retry '.repeat(45).trimEnd();
  const counter = { ...COUNTER, claim: long };
  const notChecked = [long, 'Skipped v2.1. Later.'];
  const evidence = `Shown: v3\n  Not shown: ${ long }\nNot shown: v2\nVerdict: unsupported`;
  const run = await runDive([
    ...CHALLENGE,
    ['gather-web', { claims: [{ ...CLAIM, claim: long }], notChecked }],
    ['codex-vote:Q1.C1', { ...REFUTED, digests: `${ ANSWER.digests } 5df97cc1` }],
    ['codex-read:Q1.C1', { claims: [counter], notChecked: [] }],
    ['completeness', setImmediate(JSON_NULL)],
    [COMPARISON, { evidence }],
  ]);
  const synthesis = findCall(run, 'synthesize')?.prompt ?? '';

  assert.ok(synthesis.includes([
    `- ${ 'retry '.repeat(38) }retry... | <${ CLAIM.url }> | not supported 0 of 1: Not shown: ${ 'retry '.repeat(30) }retry...`,
    `  Not shown: Codex found against it: ${ long } (${ COUNTER.url })`,
  ].join('\n')));
  assert.ok(synthesis.includes(`- Not checked (Q1): ${ 'retry '.repeat(32) }retry...\n`));
  assert.ok(synthesis.includes('- Not checked (Q1): Skipped v2.1.\n'));
  assert.match(findCall(run, 'codex-gather:Q1')?.prompt ?? '', /notChecked, give at most five distinct notes/u);
});

test('keeps the counterclaim under a claim verified by the comparison', async () => {
  const run = await runDive([
    ...CHALLENGE,
    ['completeness', setImmediate(JSON_NULL)],
    [COMPARISON, SUPPORTED],
  ]);
  const synthesis = findCall(run, 'synthesize')?.prompt ?? '';

  assert.ok(synthesis.includes(`verified 1 of 1\n  ${ EVIDENCE }\n`));
  assert.match(synthesis, /Keep each line of evidence against a verified claim under its fact/u);
});

test('keeps both negative votes and the counterclaim when the comparison abstains', async () => {
  const run = await runDive([
    ...CHALLENGE,
    ['verify-web:Q1.C1.v1', UNSUPPORTED],
    ['verify-web:Q1.C1.v2', UNSUPPORTED],
    [COMPARISON, UNOPENED],
    ['completeness', setImmediate(JSON_NULL)],
  ]);
  const synthesis = findCall(run, 'synthesize')?.prompt ?? '';

  assert.ok(synthesis.includes(`not supported 0 of 2: Not shown: retries\n  ${ EVIDENCE }`));
  assert.partialDeepStrictEqual(run.returned, {
    stats: { codex: { refuted: 0, counterclaims: 1 } },
  });
});

test('keeps two negative votes before or after a supporting comparison', async () => {
  const runs = await Promise.all([
    [setImmediate(UNSUPPORTED), SUPPORTED],
    [UNSUPPORTED, setImmediate(SUPPORTED)],
  ].map(([second, comparison]) => runDive([
    ...CHALLENGE,
    ['verify-web:Q1.C1.v1', UNSUPPORTED],
    ['verify-web:Q1.C1.v2', second],
    [COMPARISON, comparison],
    ['completeness', setImmediate(JSON_NULL)],
  ])));

  assert.ok(runs.every((run) => (findCall(run, 'synthesize')?.prompt ?? '').includes(
    `not supported 0 of 2: Not shown: retries\n  ${ EVIDENCE }`,
  )));
});

test('settles an open claim with a supporting comparison and counts no refutation', async () => {
  const run = await runDive([
    ...CHALLENGE,
    ['verify-web:Q1.C1.v1', UNOPENED],
    ['verify-web:Q1.C1.v2', UNOPENED],
    [COMPARISON, SUPPORTED],
    ['completeness', setImmediate(JSON_NULL)],
  ]);

  assert.partialDeepStrictEqual(run.returned, {
    stats: { verified: { web: 1 }, codex: { refuted: 0, counterclaims: 1 } },
  });
});

test('a supporting comparison settles the claim when the first page did not open', async () => {
  const run = await runDive([
    ...TWO_SUPPORTING_VOTES,
    [COMPARISON, SUPPORTED],
    ['completeness', setImmediate(JSON_NULL)],
  ]);
  const synthesis = findCall(run, 'synthesize')?.prompt ?? '';

  assert.partialDeepStrictEqual(run.returned, { stats: { verified: { web: 1 } } });
  assert.ok(synthesis.includes(`verified 1 of 1\n  ${ EVIDENCE }`));
});

test('keeps both supporting votes when the comparison cannot open a page', async () => {
  const run = await runDive([
    ...TWO_SUPPORTING_VOTES,
    [COMPARISON, UNOPENED],
    ['completeness', setImmediate(JSON_NULL)],
  ]);
  const synthesis = findCall(run, 'synthesize')?.prompt ?? '';

  assert.ok(synthesis.includes(`verified 2 of 2\n  ${ EVIDENCE }`));
});

test('keeps the checked counterclaim and URL under an unverified claim', async () => {
  const run = await runDive([
    ...CHALLENGE,
    ['verify-web:Q1.C1.v1', UNOPENED],
    ['verify-web:Q1.C1.v2', SUPPORTED],
    ['verify-web-third:Q1.C1.v3', UNOPENED],
    [COMPARISON, UNOPENED],
    ['completeness', setImmediate(JSON_NULL)],
  ]);
  const synthesis = findCall(run, 'synthesize')?.prompt ?? '';

  assert.ok(synthesis.includes(
    `## Unverified\n\n- ${ CLAIM.claim } | <${ CLAIM.url }> | undecided 1 of 1\n  ${ EVIDENCE }\n`,
  ));
});

test('compares and prints both confirmed counterclaims in one decision', async () => {
  const run = await runDive([
    ...TWO_COUNTERS,
    [COMPARISON, SUPPORTED],
    ['completeness', setImmediate(JSON_NULL)],
  ]);
  const patch = `Not shown: Codex found against it: ${ PATCH.claim } (${ PATCH.url })`;
  const comparison = findCall(run, COMPARISON)?.prompt ?? '';
  const synthesis = findCall(run, 'synthesize')?.prompt ?? '';

  assert.deepEqual(listLabels(run, 'verify-web-third'), [COMPARISON]);
  assert.ok(comparison.includes(`${ EVIDENCE }\n${ patch }`));
  assert.ok(synthesis.includes(`verified 1 of 1\n  ${ EVIDENCE }\n  ${ patch }`));
  assert.match(synthesis, /1 votes, 0 refuted, 2 confirmed counterclaims/u);
  assert.partialDeepStrictEqual(run.returned, {
    stats: { codex: { refuted: 0, counterclaims: 2 } },
  });
});

test('keeps a confirmed counterclaim while the other check is pending', async () => {
  const run = await runDive([
    ...TWO_COUNTERS,
    ['verify-web:Q1.C1.against1', Promise.withResolvers<never>().promise],
    ['completeness', setImmediate(JSON_NULL)],
  ]);
  const synthesis = findCall(run, 'synthesize')?.prompt ?? '';

  assert.ok(synthesis.includes(`${ PATCH.claim } (${ PATCH.url })`));
  assert.ok(!synthesis.includes(EVIDENCE));
  assert.partialDeepStrictEqual(run.returned, {
    stats: { codex: { refuted: 0, counterclaims: 1 } },
  });
});

test('keeps the two third votes distinct when the first agent casts no vote', async () => {
  const run = await runDive([
    ...CHALLENGE,
    ['verify-web:Q1.C1.v1', JSON_NULL],
    ['verify-web:Q1.C1.v2', SUPPORTED],
    ['verify-web-third:Q1.C1.v3', SUPPORTED],
    [COMPARISON, UNSUPPORTED],
    ['completeness', setImmediate(JSON_NULL)],
  ]);

  assert.deepEqual(listLabels(run, 'verify-web-third'), [
    COMPARISON,
    'verify-web-third:Q1.C1.v3',
  ]);
  assert.match(findCall(run, 'synthesize')?.prompt ?? '', /not supported 0 of 1/u);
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

test('gives the reader of the answer and the comparison the return rule once', async () => {
  const run = await runDive([...CHALLENGE, ['completeness', setImmediate(JSON_NULL)]]);
  const rule =
    '- You are one stage of a workflow. Return through the structured output alone: it is the one form of return here, in place of any other your rules name.';

  assert.deepEqual(
    ['codex-read:Q1.C1', COMPARISON].map((label) => (
      findCall(run, label)?.prompt.split('\n').filter((line) => line === rule).length
    )),
    [1, 1],
  );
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

// Release the vote on entry to the stage and let its checks run before
// that stage answers on the next turn of the event loop.
async function refuteDuring(stage: 'completeness' | 'synthesize'): Promise<WorkflowRun> {
  const vote = Promise.withResolvers<typeof REFUTED>();

  return await runDive([
    ...CHALLENGE,
    ['codex-vote:Q1.C1', vote.promise],
    [COMPARISON, UNSUPPORTED],
    [stage, setImmediate(stage === 'completeness' ? JSON_NULL : { outcome: 'written' })],
  ], (label) => {
    if (label === stage) {
      vote.resolve(REFUTED);
    }
  });
}

// One web question and a claim its first verify agent supports, with answers
// by label or stage for the calls each test changes.
async function runDive(
  overrides: readonly (readonly [string, unknown])[],
  onCall?: (label: string) => void,
): Promise<WorkflowRun> {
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

    onCall?.(label);

    return answers.get(label) ?? answers.get(stage) ?? JSON_NULL;
  });
}
