import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { test } from 'node:test';
import { type Answer, checkClaim } from '../../../hooks/codex/contextus/research/check-claim.ts';
import {
  cachedStage, diveReport, needsReconciliation, readFindings,
} from '../../../hooks/codex/contextus/research/dive-store.ts';
import { research } from '../../../hooks/codex/contextus/research/research.ts';
import { researchFile } from '../../../hooks/codex/contextus/research/research-file.ts';
import {
  checkResearch, researchProof,
} from '../../../hooks/codex/contextus/research/research-proof.ts';
import { followUps, scope } from '../../../hooks/codex/contextus/research/scope.ts';
import { sources } from '../../../hooks/codex/orchestra/roles/sources.ts';
import { makeLab } from '../fixtures/make-lab.ts';

const PLAN = '2026-12/demo';
const QUESTION = { question: 'Which words?', paths: ['src/words.ts'] } as const;
const CLAIM = {
  path: 'src/words.ts', line: 2, endLine: 2, claim: 'Returns words', excerpt: 'return words;',
} as const;
const QUESTIONS = [
  QUESTION, { ...QUESTION, question: 'Which export?' }, { ...QUESTION, question: 'Which type?' },
] as const;

test('an unavailable client costs no launch and allows a retry after repair', async (t) => {
  const { root } = makeLab(t);
  const step = { label: 'gather-repo:Q1', mode: 'gather', input: 'one' } as const;

  writeFileSync(join(root, 'state.json'), '{"state":"failed"}');
  await assert.rejects(cachedStage(root, step, () => Promise.reject(new Error('Missing CLI'))));
  assert.equal(diveReport(root).launches, 0);
  assert.equal(needsReconciliation(root), false);
  const reply = { thread: 'second', reply: { claims: [] } };

  assert.deepEqual(await cachedStage(root, step, () => Promise.resolve(reply)), reply);
  assert.equal(diveReport(root).launches, 1);
  assert.equal(needsReconciliation(root), false);
  assert.equal(needsReconciliation(root, { state: 'running' }), true);
});

test('never classifies old pending stages as confirmed non-launches', (t) => {
  const { root } = makeLab(t);

  writeFileSync(join(root, 'state.json'), '{}');
  mkdirSync(join(root, 'stages'));
  writeFileSync(join(root, 'stages/prior.json'), '{"status":"pending","label":"old"}');
  const report = diveReport(root);

  assert.equal(report.unknownLaunches, 1);
  assert.match(JSON.stringify(report.calls), /"launched":"unknown"/);
});

const FAILURES = [['lost start', 0, 1], ['lost reply', 1, 0], ['throwing reader', 1, 0]] as const;

for (const [fault, known, unknown] of FAILURES) {
  test(`${ fault } preserves launch evidence and blocks retry`, async (t) => {
    const { root } = makeLab(t);
    const step = { label: 'verify-repo:Q1.C1', mode: 'verify', input: 'two' } as const;

    writeFileSync(join(root, 'state.json'), '{}');
    await assert.rejects(cachedStage(root, step, (stage, worker) => {
      worker.starting();

      if (fault !== 'lost start') {
        worker.started('first');
        worker.clarifying();
        assert.equal(diveReport(root).clarifications, 1);
      }

      if (fault === 'throwing reader') {
        JSON.parse('{');
      }

      return Promise.reject(new Error(stage.label));
    }), /verify-repo|JSON/);
    const report = diveReport(root);

    assert.equal(report.launches, known);
    assert.equal(report.unknownLaunches, unknown);
    assert.equal(report.clarifications, known);
    await assert.rejects(cachedStage(root, step, () => Promise.reject(new Error('relaunched'))),
      /Reconcile/);
  });
}

test('counts a finished reply with no usable shape apart and never launches it again',
  async (t) => {
    const { root } = makeLab(t);
    const step = { label: 'verify-repo:Q1.C1', mode: 'verify', input: 'three' } as const;
    const answer = { thread: 'first', reply: 'The claim holds.' };

    writeFileSync(join(root, 'state.json'), '{"state":"failed"}');
    assert.deepEqual(await cachedStage(root, step, () => Promise.resolve(answer)), answer);
    const report = diveReport(root);

    assert.equal(report.malformedReplies, 1);
    assert.equal(report.launches, 1);
    assert.equal(report.unknownLaunches, 0);
    assert.equal(needsReconciliation(root), false);
    assert.deepEqual(await cachedStage(root, step,
      () => Promise.reject(new Error('relaunched'))), answer);
  });

test('counts a finished reply of its stage shape as well formed', async (t) => {
  const { root } = makeLab(t);
  const step = { label: 'gather-repo:Q1', mode: 'gather', input: 'four' } as const;

  writeFileSync(join(root, 'state.json'), '{"state":"failed"}');
  await cachedStage(root, step, () => Promise.resolve({ thread: 'first', reply: { claims: [] } }));
  assert.equal(diveReport(root).malformedReplies, 0);
});

test('requires bounded repository scope and drops out-of-scope followups', (t) => {
  const { cwd } = makeLab(t);
  const follow = { ...QUESTION, lane: 'repository' };

  assert.equal(scope(cwd, { plan: PLAN, questions: QUESTIONS }).questions.length, 3);
  assert.throws(() => scope(cwd, { plan: PLAN, questions: [QUESTION] }));
  assert.throws(() => scope(cwd, { plan: PLAN, questions: Array(13).fill(QUESTION) }));
  assert.throws(() => scope(cwd, { plan: '../demo', questions: QUESTIONS }));
  assert.throws(() => scope(cwd, {
    plan: PLAN, questions: [...QUESTIONS, { lane: 'unknown', question: 'where' }],
  }), /lane/);
  assert.deepEqual(followUps({ followUps: [follow] }, ['else.ts']), []);
  const extra = [1, 2, 3, 4, 5, 6].map((i) =>
    ({ ...follow, question: `Which item ${ String(i) }?` }));

  assert.equal(followUps({ followUps: extra }, QUESTION.paths).length, 4);
});

test('an independent checker must see the exact source at the cited lines', async (t) => {
  const { cwd } = makeLab(t);
  const input = { question: QUESTION, claim: CLAIM, label: 'check', gatherer: 'first' };
  const reply = { evidence: 'Shown: src/words.ts:2 returns words\nVerdict: supported' };
  const snapshot = sources(cwd, QUESTION.paths);
  const answer = (thread: string) => Promise.resolve({ thread, reply });

  await assert.rejects(checkClaim(snapshot, input, () => answer('first')), /fresh/);
  const valid = await checkClaim(snapshot, input, () => answer('second'));
  const wrong = await checkClaim(snapshot, { ...input, claim: { ...CLAIM, path: '../data' } },
    () => Promise.reject(new Error('must not open the path')));

  assert.equal(valid.outcome, 'verified');
  assert.equal(wrong.outcome, 'undecided');
});

test('one follow-up round, durable stages and a write-once digest leave other files alone',
  async (t) => {
    const { cwd, root } = makeLab(t);
    const selected = scope(cwd, { plan: PLAN, questions: QUESTIONS });
    const directory = join(cwd, '.yapus/plans', PLAN);
    const manual = join(directory, 'research.md');
    const calls: string[] = [];
    const run = () => research(cwd, selected, (step) => cachedStage(root, step, (stage) => {
      calls.push(stage.label);

      const replies = {
        gather: { complete: false, claims: [{ ...CLAIM, claim: `Fact ${ stage.label }` }] },
        verify: { evidence: 'Shown: src/words.ts:2 implementation\nVerdict: supported' },
        completeness: { followUps: [{
          ...QUESTION, lane: 'repository', from: 'Q1', question: 'What is missing?',
        }] },
      };

      return Promise.resolve({ thread: stage.label, reply: replies[stage.mode] });
    }));

    mkdirSync(directory, { recursive: true });
    writeFileSync(manual, 'original');
    const findings = await run();

    assert.equal(findings.length, 4);
    assert.equal(findings[0]?.outcome, 'verified');
    assert.equal(calls.length, 9);
    assert.deepEqual(await run(), findings);
    assert.equal(calls.length, 9);
    const report = { findings, web: 'not used' } as const;
    const path = researchFile(cwd, PLAN, report);

    assert.equal(path, join(directory, 'research', basename(path)));
    assert.match(basename(path), /^[a-f0-9]{8}\.md$/);
    assert.equal(researchFile(cwd, PLAN, report), path);
    assert.equal(readFileSync(manual, 'utf8'), 'original');
    writeFileSync(path, 'later');
    assert.throws(() => researchFile(cwd, PLAN, report), /already/);
    assert.equal(readFileSync(path, 'utf8'), 'later');
    symlinkSync(root, join(cwd, '.yapus/plans/2026-12/elsewhere'));
    assert.throws(() => researchFile(cwd, '2026-12/elsewhere', report), /linked/);
    mkdirSync(join(cwd, '.yapus/plans/2026-12/linked'));
    symlinkSync(root, join(cwd, '.yapus/plans/2026-12/linked/research'));
    assert.throws(() => researchFile(cwd, '2026-12/linked', report), /linked/);
  });

test('rechecks the plan, agreement and exact sources just before saving research', (t) => {
  const { cwd, env } = makeLab(t);
  const where = { env, initial: cwd, session: 'test' };
  const dir = join(cwd, '.yapus/plans', PLAN);
  const groups = QUESTIONS.map((entry) => entry.paths);

  assert.throws(() => researchProof(where, PLAN, groups), /existing plan directory/);
  mkdirSync(dir, { recursive: true });

  const proof = researchProof(where, PLAN, groups);
  const check = () => {
    checkResearch(where, { proof, plan: PLAN, groups });
  };
  const file = join(cwd, 'src/words.ts');
  const text = readFileSync(file);

  check();
  writeFileSync(file, 'modified\n');
  assert.throws(check, /Sources/);
  writeFileSync(file, text);
  check();
  writeFileSync(join(dir, 'agreement.md'), 'Pending');
  assert.throws(check, /agreement/);
});

const WEB = { lane: 'web', question: 'Which public release?' } as const;

test('web questions take no local files and keep follow-ups in their original lane', (t) => {
  const { cwd } = makeLab(t);
  const mixed = scope(cwd, { plan: PLAN, questions: [...QUESTIONS, WEB] });

  assert.deepEqual(mixed.questions.at(-1), WEB);
  assert.throws(() => scope(cwd, { plan: PLAN, questions: [...QUESTIONS, WEB, WEB] }), /distinct/);
  assert.throws(() => scope(cwd, { plan: PLAN, questions: [...QUESTIONS,
    { ...WEB, paths: QUESTION.paths }] }), /paths/);
  const next = { ...WEB, question: 'Which date?' };

  assert.deepEqual(followUps({ followUps: [
    { ...next, from: 'Q1' }, { ...next, from: 'Q4', paths: QUESTION.paths },
    { ...QUESTION, question: 'Which file?', lane: 'repository', from: 'Q4' },
    { ...next, from: 'Q4' }, { ...next, from: 'Q4' },
  ] }, QUESTION.paths, [
    { ...QUESTION, id: 'Q1', unresolved: true }, { ...WEB, id: 'Q4', unresolved: true },
  ]), [next]);
});

test('cached page and search observations survive a mixed dive and its research file',
  async (t) => {
    const { root, cwd } = makeLab(t);
    const plan = scope(cwd, { plan: PLAN, questions: [...QUESTIONS, WEB] });
    const url = 'https://example.org/page';
    const opened = { kind: 'open', url } as const;
    const search = { kind: 'search', query: 'release' } as const;
    const yes = { evidence: `Shown: ${ url } released\nVerdict: supported` };
    const no = { evidence: 'Not shown: date\nVerdict: unsupported' };
    const claims = [{ claim: 'Released', url }, { claim: 'Released today', url }];
    const answers = new Map<string, Omit<Answer, 'thread'>>([
      ['gather-web:Q4', { reply: { claims }, actions: [opened] }],
      ['verify-web:Q4.C1', { reply: yes, actions: [opened] }],
      ['verify-web:Q4.C2', { reply: { evidence: 'Not shown: page\nVerdict: unopened' },
        actions: [opened] }],
      ['search-web:Q4.C2.v1', { reply: yes, actions: [search] }],
      ['search-web:Q4.C2.v2', { reply: no, actions: [search] }],
      ['search-web:Q4.C2.v3', { reply: no, actions: [search] }],
    ] as const);
    const seen: string[] = [];
    const run = () => research(cwd, plan, (stage) => cachedStage(root, stage, (step) => {
      seen.push(step.label);
      const fallback = { reply: { claims: [], followUps: [] } };

      return Promise.resolve({ thread: step.label, ...answers.get(step.label) ?? fallback });
    }));
    const findings = await run();
    const count = seen.length;

    assert.deepEqual(findings.slice(3).map((entry) => entry.outcome),
      ['verified', 'not supported']);
    assert.deepEqual(await run(), findings);
    assert.equal(seen.length, count);
    mkdirSync(join(cwd, '.yapus/plans', PLAN), { recursive: true });
    writeFileSync(join(root, 'state.json'), JSON.stringify({ findings, groups: ['web'] }));
    assert.equal(diveReport(root).web, 'used');
    const path = researchFile(cwd, PLAN, readFindings(root));

    assert.match(readFileSync(path, 'utf8'), /Web research was used/);
  });
