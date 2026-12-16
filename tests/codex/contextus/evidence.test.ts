import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { checkClaim, citations } from '../../../hooks/codex/contextus/research/check-claim.ts';
import { researchFile } from '../../../hooks/codex/contextus/research/research-file.ts';
import { followUps, scope } from '../../../hooks/codex/contextus/research/scope.ts';
import { needsClarification, vote } from '../../../hooks/codex/contextus/research/judge.ts';
import { research } from '../../../hooks/codex/contextus/research/research.ts';
import { sources } from '../../../hooks/codex/orchestra/roles/sources.ts';
import { makeLab } from '../fixtures/make-lab.ts';

const PLAN = '2026-12/facts';
const QUESTION = { lane: 'repository', question: 'Which export?', paths: ['src/words.ts'] };
const CLAIM = {
  claim: 'Returns words', path: 'src/words.ts', line: 2, endLine: 2, excerpt: 'return words;',
};

test('report preserves comparisons, snippets and line boundaries as inert text', (t) => {
  const { cwd } = makeLab(t);

  mkdirSync(join(cwd, '.yapus/plans', PLAN), { recursive: true });
  const path = researchFile(cwd, PLAN, [{
    question: 'Which condition?', claim: 'servers.length > 0 && x < y and `a|b`',
    source: 'src/words.ts:1', outcome: 'undecided',
    evidence: 'Shown: 1 < 2\n## injected\n<script>close()</script>\n[example](file:///etc/file)',
  }]);
  const text = readFileSync(path, 'utf8');

  assert.match(text, /length &gt; 0 &amp;&amp; x &lt; y/);
  assert.match(text, /&#96;a&#124;b&#96;/);
  assert.doesNotMatch(text, /<script>|^## injected|\]\(file:/m);
  assert.match(text, /&lt;script&gt;/);
});

test('duplicate source questions do not count toward the required three', (t) => {
  const { cwd } = makeLab(t);

  assert.throws(() => scope(cwd, { plan: PLAN,
    questions: [QUESTION, { ...QUESTION, question: ' WHICH    export? ' },
      { ...QUESTION, question: 'Type?' }] }),
  /distinct/);
  assert.equal(followUps({ followUps: [QUESTION, QUESTION] }, QUESTION.paths).length, 1);
});

test('refuses two incompatible verdicts even when the final line says supported', () => {
  assert.equal(vote({ evidence: 'Shown: ok\nVerdict: unsupported\nVerdict: supported' }),
    'unopened');
  assert.equal(vote({ evidence: 'Shown: ok\nNot shown: x\nVerdict: supported' }), 'unopened');
  assert.equal(vote({ evidence: 'Hidden: x\nShown: ok\nVerdict: supported' }), 'unopened');
});

test('a negative finding must be proven and a mixed vote never counts as support', () => {
  const mixed = { evidence: 'Shown: two arms\nNot shown: cost\nVerdict: supported' };
  const negative = 'Shown: exhaustive list excludes the option\nVerdict: supported';

  assert.equal(needsClarification(JSON.stringify(mixed)), true);
  assert.equal(vote(mixed), 'unopened');
  assert.equal(needsClarification(JSON.stringify({ evidence: negative })), false);
  assert.equal(vote({ evidence: negative }), 'supported');
  assert.equal(vote({ evidence: 'Not shown: missing fact\nVerdict: unsupported' }), 'unsupported');
});

test('reuses identical evidence only in the same source snapshot', async (t) => {
  const { cwd } = makeLab(t);

  writeFileSync(join(cwd, 'extra.ts'), 'export const companion = 1;');
  const chosen = scope(cwd, { plan: PLAN, questions: [
    QUESTION, { ...QUESTION, question: 'Which return?' },
    { ...QUESTION, question: 'What else?', paths: [...QUESTION.paths, 'extra.ts'] },
  ] });
  const asked: string[] = [];

  await research(cwd, chosen, (stage) => {
    asked.push(stage.label);

    const replies = {
      gather: { claims: [CLAIM, CLAIM] },
      verify: { evidence: 'Shown: code\nVerdict: supported' },
      completeness: { followUps: [{ ...QUESTION, from: 'Q1', question: 'Same export?' }] },
    };

    return Promise.resolve({ thread: stage.label, reply: replies[stage.mode] });
  });

  assert.deepEqual(asked, ['gather-repo:Q1', 'verify-repo:Q1.C1', 'gather-repo:Q2',
    'gather-repo:Q3', 'verify-repo:Q3.C1', 'completeness']);
});

test('a completed question cannot be reopened by a paraphrase or a changed source list', () => {
  const allowed = ['src/words.ts', 'other.ts'];
  const coverage = [
    { ...QUESTION, paths: allowed, id: 'Q1', unresolved: false },
    { ...QUESTION, id: 'Q2', question: 'Which parameter?', unresolved: true },
  ];
  const extra = { ...QUESTION, from: 'Q2', question: 'Which parameter type?' };

  assert.deepEqual(followUps({ followUps: [
    { ...QUESTION, from: 'Q1', question: 'Name the export' },
    { ...extra, paths: ['other.ts'] }, { ...extra, question: ' WHICH EXPORT?' },
    extra, { ...extra, question: 'Which parameter type?  ' },
  ] }, allowed, coverage), [{ question: 'Which parameter type?', paths: ['src/words.ts'] }]);
});

test('the verifier sees only the files allowed for its question', async (t) => {
  const { cwd } = makeLab(t);
  const question = { ...QUESTION, paths: [...QUESTION.paths, 'other.ts'] };

  writeFileSync(join(cwd, 'other.ts'), 'export const proof = 1;');
  writeFileSync(join(cwd, 'secret.ts'), 'outside this question');
  const check = { question, claim: CLAIM, label: 'check', gatherer: 'reader' };
  const snapshot = sources(cwd, [...question.paths, 'secret.ts']);
  const found = await checkClaim(snapshot, check, (stage) => {
    assert.match(stage.input, /export const proof/);
    assert.doesNotMatch(stage.input, /outside this question/);

    return Promise.resolve({ thread: 'independent',
      reply: { evidence: 'Shown: return words;\nVerdict: supported' } });
  });

  assert.equal(found.outcome, 'verified');
  const partial = { ...CLAIM, excerpt: 'words' };
  const wrong = await checkClaim(snapshot, { ...check, claim: partial },
    () => Promise.reject(new Error('partial evidence')));

  assert.equal(wrong.outcome, 'undecided');
  assert.equal(citations({ claims: [CLAIM, CLAIM] }).length, 1);
});

test('verification uses the gathered snapshot even if a related file changes briefly',
  async (t) => {
    const { cwd } = makeLab(t);
    const path = join(cwd, 'other.ts');
    const calls: string[] = [];
    const questions = ['a', 'b', 'c'].map((question) => ({
      question, paths: ['src/words.ts', 'other.ts'],
    }));

    writeFileSync(path, 'original');
    const selected = scope(cwd, { plan: PLAN, questions });

    await research(cwd, selected, (stage) => {
      if (stage.mode === 'verify') {
        calls.push(stage.input);
        writeFileSync(path, 'original');
      }

      if (stage.label === 'gather-repo:Q1') {
        writeFileSync(path, 'transient');
      }

      return Promise.resolve({ thread: stage.label, reply: { claims: [CLAIM] } });
    });

    assert.equal(calls.length, 1);
    assert.match(calls[0] ?? '', /original/);
    assert.doesNotMatch(calls[0] ?? '', /transient/);
  });
