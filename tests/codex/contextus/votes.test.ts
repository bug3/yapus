import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkWebClaim } from '../../../hooks/codex/contextus/research/check-claim.ts';
import {
  judge, needsClarification, type Outcome, vote,
} from '../../../hooks/codex/contextus/research/judge.ts';
import { isRecord } from '../../../hooks/shared/is-record.ts';
import { findCall } from '../../plugins/contextus/workflows/find-call.ts';
import {
  FIXED_ARGS, getFixedAnswer, SCRIPT_PATH,
} from '../../plugins/contextus/workflows/get-fixed-answer.ts';
import { runWorkflow, type WorkflowRun } from '../../plugins/contextus/workflows/run-workflow.ts';

function answer(label: string): unknown {
  return getFixedAnswer({ prompt: '', options: { label } });
}

function synthesisLines(run: WorkflowRun): readonly string[] {
  const synthesis = findCall(run, 'synthesize');

  assert.ok(synthesis !== undefined);

  return synthesis.prompt.split('\n');
}

function claudeOutcome(lines: readonly string[], label: string, index: number): string {
  const gathered = answer(label);

  assert.ok(isRecord(gathered) && Array.isArray(gathered.claims));

  const entry: unknown = gathered.claims[index];

  assert.ok(isRecord(entry) && typeof entry.claim === 'string');

  const prefix = `- ${ entry.claim } | `;
  const matching = lines.filter((line) => line.startsWith(prefix));

  assert.equal(matching.length, 1, entry.claim);
  const row = matching[0] ?? '';

  const outcome = /^[^|]+ \| (verified|not supported|undecided) \d+ of \d+(?:: .+)?$/
    .exec(row.slice(prefix.length))?.[1];

  assert.ok(outcome !== undefined, row);

  return outcome;
}

function assertAgreement(claude: string, codex: Outcome, expected: Outcome): void {
  assert.equal(claude, expected);
  assert.equal(codex, expected);
}

test('the original Claude workflow and Codex agree on the fixed vote vectors', async () => {
  const claude = await runWorkflow(SCRIPT_PATH, FIXED_ARGS, getFixedAnswer);
  const lines = synthesisLines(claude);
  const a = answer('verify-web:Q4.C2.v1');
  const b = answer('verify-web:Q4.C2.v2');
  const c = answer('verify-web-third:Q4.C2.v3');

  assert.ok(claude.calls.some((call) => call.options.label === 'verify-web-third:Q4.C2.v3'));
  assertAgreement(
    claudeOutcome(lines, 'gather-repo:Q1', 0),
    judge('repository', [answer('verify-repo:Q1.C1')]),
    'verified',
  );
  assertAgreement(
    claudeOutcome(lines, 'gather-repo:Q1', 1),
    judge('repository', [answer('verify-repo:Q1.C2')]),
    'not supported',
  );
  assertAgreement(
    claudeOutcome(lines, 'gather-repo:Q2', 0),
    judge('repository', [answer('verify-repo:Q2.C1')]),
    'undecided',
  );
  assertAgreement(
    claudeOutcome(lines, 'gather-web:Q4', 0),
    judge('page', [answer('verify-web:Q4.C1.v1')]),
    'verified',
  );
  assert.equal(judge('web', [a, b]), 'undecided');
  assertAgreement(claudeOutcome(lines, 'gather-web:Q4', 1), judge('web', [a, b, c]), 'verified');
  assert.equal(judge('web', [a, a, b]), 'not supported');
  assert.equal(judge('web', [a, undefined]), 'undecided');
});

test('Codex rejects conflicting verdicts where Claude uses the last verdict', async () => {
  const negative = { evidence: 'Shown: a\nVerdict: supported\nVerdict: unsupported' };
  const positive = { evidence: 'Shown: b\nVerdict: unsupported\nVerdict: supported' };
  // Each last verdict reverses the ordinary outcome for its own claim.
  const overrides = new Map([
    ['verify-repo:Q1.C1', negative],
    ['verify-repo:Q1.C2', positive],
  ]);
  const claude = await runWorkflow(SCRIPT_PATH, FIXED_ARGS, (call) =>
    overrides.get(String(call.options.label)) ?? getFixedAnswer(call));
  const lines = synthesisLines(claude);

  assert.equal(claudeOutcome(lines, 'gather-repo:Q1', 0), 'not supported');
  assert.equal(claudeOutcome(lines, 'gather-repo:Q1', 1), 'verified');
  assert.equal(vote(negative), 'unopened');
  assert.equal(vote(positive), 'unopened');
});

test('never counts missing evidence, variant labels or an unreachable source as support', () => {
  assert.equal(vote({ evidence: 'Verdict: supported' }), 'unopened');
  assert.equal(vote({ evidence: 'Not shown: contradiction\nVerdict: supported' }), 'unopened');
  assert.equal(vote({ evidence: 'Shown: a\n**Not shown**: b\nVerdict: supported' }), 'unopened');
  assert.equal(vote({ evidence: 'Not shown: no file\nVerdict: unopened' }), 'unopened');
});

test('asks a fenced verifier reply with a missing fact and a positive verdict to clarify', () => {
  const evidence = 'Shown: a\nNot shown: b\nVerdict: supported';

  assert.equal(needsClarification(`\`\`\`json\n${ JSON.stringify({ evidence }) }\n\`\`\``), true);
});

test('reads a verifier reply that is not JSON as one with nothing to clarify', () => {
  assert.equal(needsClarification('The claim holds.'), false);
});

test('two negative searches outweigh a positive first search', () => {
  const yes = { evidence: 'Shown: fact\nVerdict: supported' };
  const no = { evidence: 'Not shown: fact\nVerdict: unsupported' };

  assert.equal(judge('web', [yes, no, no]), 'not supported');
  assert.equal(judge('web', [yes, no, undefined]), 'undecided');
  assert.equal(judge('web', [yes, yes, no]), 'verified');
});

const PAGE = 'https://example.org/releases';
const CHECK = {
  question: { lane: 'web', question: 'Released?' },
  claim: { claim: 'Released', url: PAGE }, label: 'Q1.C1', gatherer: 'source',
} as const;

test('a quoted missing fact leaves an opened page undecided without searches', async () => {
  const reply = { evidence: `Shown: ${ PAGE } released\n> Not shown: date\nVerdict: supported` };
  const finding = await checkWebClaim(CHECK, (stage) => {
    assert.equal(stage.label, 'verify-web:Q1.C1');

    return Promise.resolve({ thread: 'page', reply, actions: [{ kind: 'open', url: PAGE }] });
  });

  assert.equal(finding.outcome, 'undecided');
});

test('a heading with a missing fact cannot supply a second supporting search', async () => {
  const replies = new Map([
    ['search-web:Q1.C1.v1', { evidence: 'Shown: release\nVerdict: supported' }],
    ['search-web:Q1.C1.v2', { evidence: 'Shown: page\n## Not shown: date\nVerdict: supported' }],
    ['search-web:Q1.C1.v3', { evidence: 'Not shown: date\nVerdict: unsupported' }],
  ]);
  const finding = await checkWebClaim(CHECK,
    ({ label }) => Promise.resolve({
      thread: label, actions: [{ kind: 'search', query: 'release' }], reply: replies.get(label),
    }));

  assert.equal(finding.outcome, 'undecided');
});

test('a quoted verdict cannot supply a search majority', () => {
  const yes = { evidence: 'Shown: release\nVerdict: supported' };
  const mixed = { evidence: 'Shown: release\n> Verdict: unsupported\nVerdict: supported' };

  assert.equal(judge('web', [yes, mixed, undefined]), 'undecided');
});
