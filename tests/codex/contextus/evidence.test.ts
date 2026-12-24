import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { checkClaim, citations } from '../../../hooks/codex/contextus/research/check-claim.ts';
import { INSTRUCTIONS } from '../../../hooks/codex/contextus/research/dive.ts';
import { researchFile } from '../../../hooks/codex/contextus/research/research-file.ts';
import { followUps, scope } from '../../../hooks/codex/contextus/research/scope.ts';
import { needsClarification, vote } from '../../../hooks/codex/contextus/research/judge.ts';
import { research } from '../../../hooks/codex/contextus/research/research.ts';
import { sources } from '../../../hooks/codex/orchestra/roles/sources.ts';
import { makeLab } from '../fixtures/make-lab.ts';

const PLAN = '2026-12/facts';
const QUESTION = {
  lane: 'repository', question: 'Which export?', paths: ['src/words.ts'],
} as const;
const CLAIM = {
  claim: 'Returns words', path: 'src/words.ts', line: 2, endLine: 2, excerpt: 'return words;',
};

test('report preserves comparisons, snippets and line boundaries as inert text', (t) => {
  const { cwd } = makeLab(t);

  mkdirSync(join(cwd, '.yapus/plans', PLAN), { recursive: true });
  const path = researchFile(cwd, PLAN, { web: 'not used', findings: [{
    question: 'Which condition?', claim: 'servers.length > 0 && x < y and `a|b`',
    source: 'src/words.ts:1', outcome: 'undecided',
    evidence: 'Shown: 1 < 2 "a  b"\n## injected\n<script>close()</script>\n[example](file:///etc/file)',
  }] });
  const text = readFileSync(path, 'utf8');

  assert.match(text, /length &gt; 0 &amp;&amp; x &lt; y/);
  assert.match(text, /&#96;a&#124;b&#96;/);
  assert.doesNotMatch(text, /<script>|^## injected|\]\(file:/m);
  assert.match(text, /&lt;script&gt;/);
  assert.match(text, /"a {2}b"/);
});

test('report keeps setext underlines, list markers and bare links in evidence as text', (t) => {
  const { cwd } = makeLab(t);

  mkdirSync(join(cwd, '.yapus/plans', PLAN), { recursive: true });
  const path = researchFile(cwd, PLAN, { web: 'not used', findings: [{
    question: 'Which link?', claim: 'Links https://example.com', source: 'src/words.ts:1',
    outcome: 'undecided',
    evidence: 'Title\n===\nSubtitle\n---\n+ added\n1. first\nhttps://example.com www.example.com\n'
      + 'me@example.com',
  }] });
  const text = readFileSync(path, 'utf8');

  assert.doesNotMatch(text, /^ {2}> (=+|-+)$/m);
  assert.doesNotMatch(text, /^ {2}> ([-+*]|\d+[.)]) /m);
  assert.doesNotMatch(text, /https:\/\/|www\.|me@/);
  assert.match(text, /^ {2}> &#61;&#61;&#61;$/m);
  assert.match(text, /^ {2}> 1&#46; first$/m);
  assert.match(text, /^ {2}> https&#58;\/\/example\.com www&#46;example\.com$/m);
});

test('report writes colons and hyphens inside a line of evidence as they are', (t) => {
  const { cwd } = makeLab(t);

  mkdirSync(join(cwd, '.yapus/plans', PLAN), { recursive: true });
  const path = researchFile(cwd, PLAN, { web: 'not used', findings: [{
    question: 'Which line?', claim: 'Shows a line', source: 'src/a.ts:2', outcome: 'undecided',
    evidence: 'Shown: src/a.ts:2 - a-b = c + d @types/node',
  }] });
  const text = readFileSync(path, 'utf8');

  assert.match(text, /^- Shows a line \(src\/a\.ts:2\)$/m);
  assert.match(text, /^ {2}> Shown: src\/a\.ts:2 - a-b = c \+ d @types\/node$/m);
});

test('report writes leading marks that start no heading or list as they are', (t) => {
  const { cwd } = makeLab(t);

  mkdirSync(join(cwd, '.yapus/plans', PLAN), { recursive: true });
  const path = researchFile(cwd, PLAN, { web: 'not used', findings: [{
    question: 'Which flag?', claim: 'Shows flags', source: 'src/a.ts:2', outcome: 'undecided',
    evidence: '--force overwrites\n-1 is returned\n== value\n+= 1\n2.5 seconds',
  }] });
  const text = readFileSync(path, 'utf8');

  assert.match(text, /^ {2}> --force overwrites\n {2}> -1 is returned\n {2}> == value\n/m);
  assert.match(text, /^ {2}> \+= 1\n {2}> 2\.5 seconds$/m);
});

test('duplicate source questions do not count toward the required three', (t) => {
  const { cwd } = makeLab(t);

  assert.throws(() => scope(cwd, { plan: PLAN,
    questions: [QUESTION, { ...QUESTION, question: ' Which    export? ' },
      { ...QUESTION, question: 'Type?' }] }),
  /distinct/);
  assert.equal(followUps({ followUps: [QUESTION, QUESTION] }, QUESTION.paths).length, 1);
  const follow = ['Foo', 'foo'].map((question) => ({ ...QUESTION, question }));

  assert.equal(followUps({ followUps: follow }, QUESTION.paths).length, 2);
  const id = (question: string) => scope(cwd, { plan: PLAN, questions: [
    ...follow, { ...QUESTION, question },
  ] }).id;

  assert.equal(id('Which export?'), id('Which    export?'));
});

test('refuses two incompatible verdicts even when the final line says supported', () => {
  assert.equal(vote({ evidence: 'Shown: ok\nVerdict: unsupported\nVerdict: supported' }),
    'unopened');
  assert.equal(vote({ evidence: 'Shown: ok\nNot shown: x\nVerdict: supported' }), 'unopened');
  assert.equal(vote({ evidence: 'Hidden: x\nShown: ok\nVerdict: supported' }), 'unopened');
});

test('a negative finding must be proven and a mixed vote never counts as support', () => {
  const mixed = { evidence: 'Shown: two arms\n  Not shown: cost\nVerdict: supported' };
  const negative = 'Shown: exhaustive list excludes the option\nVerdict: supported';

  assert.equal(needsClarification(JSON.stringify(mixed)), true);
  assert.equal(vote(mixed), 'unopened');
  assert.equal(needsClarification(JSON.stringify({ evidence: negative })), false);
  assert.equal(vote({ evidence: negative }), 'supported');
  assert.equal(vote({ evidence: 'Not shown: missing fact\nVerdict: unsupported' }), 'unsupported');
});

test('reuses evidence only within the immutable snapshot seen by the gatherer', async (t) => {
  const { cwd } = makeLab(t);
  const path = join(cwd, 'extra.ts');
  const paths = [...QUESTION.paths, 'extra.ts'];

  writeFileSync(path, 'original');
  const chosen = scope(cwd, { plan: PLAN, questions: [
    { ...QUESTION, paths }, { question: 'Which return?', paths },
    { ...QUESTION, question: 'What else?' },
  ] });
  const asked: string[] = [];

  await research(cwd, chosen, (stage) => {
    asked.push(stage.label);

    if (stage.label === 'gather-repo:Q1') {
      writeFileSync(path, 'transient');
    }

    if (stage.label === 'verify-repo:Q1.C1') {
      assert.match(stage.input, /original/);
      assert.doesNotMatch(stage.input, /transient/);
      writeFileSync(path, 'original');
    }

    const replies = {
      gather: { complete: true, claims: [CLAIM, CLAIM] },
      verify: { evidence: 'Shown: src/words.ts:2 code\nVerdict: supported' },
      completeness: { followUps: [{ ...QUESTION, from: 'Q1', question: 'Same export?' }] },
    };

    return Promise.resolve({ thread: stage.label, reply: replies[stage.mode] });
  });

  assert.deepEqual(asked, ['gather-repo:Q1', 'verify-repo:Q1.C1', 'gather-repo:Q2',
    'gather-repo:Q3', 'verify-repo:Q3.C1', 'completeness']);
});

test('a question marked complete stays unresolved when claims were dropped or cut',
  async (t) => {
    const { cwd } = makeLab(t);
    const chosen = scope(cwd, { plan: PLAN, questions: [QUESTION,
      { ...QUESTION, question: 'Which return?' }, { ...QUESTION, question: 'What else?' }] });
    const nine = [...Array(9).keys()].map((index) =>
      ({ ...CLAIM, claim: `Fact ${ String(index) }` }));
    const gathered = new Map<string, unknown[]>([
      ['gather-repo:Q1', [CLAIM]], ['gather-repo:Q2', nine],
      ['gather-repo:Q3', [CLAIM, { ...CLAIM, line: 'two' }]],
    ]);
    const inputs = new Map<string, string>();

    await research(cwd, chosen, (stage) => {
      inputs.set(stage.mode, stage.input);
      const replies = {
        gather: { complete: true, claims: gathered.get(stage.label) },
        verify: { evidence: 'Shown: src/words.ts:2 code\nVerdict: supported' },
        completeness: { followUps: [] },
      };

      return Promise.resolve({ thread: stage.label, reply: replies[stage.mode] });
    });
    assert.deepEqual(inputs.get('completeness')?.match(/"unresolved":\w+/g),
      ['"unresolved":false', '"unresolved":true', '"unresolved":true']);
  });

test('a dive asks its gatherer for no more claims than a question keeps', () => {
  assert.match(INSTRUCTIONS.gather, /at most 8 claims/);
});

test('a dive tells its gatherer to cite the shown numbers and quote without them', () => {
  assert.ok(INSTRUCTIONS.gather.includes('Each source line starts with its number and a tab. '
    + 'Cite those numbers. Copy the excerpt as whole lines without the numbers.'));
});

test('a gatherer sees each source line under the number that its citation passes with',
  async (t) => {
    const { cwd } = makeLab(t);
    const log = 'start\r\n10%\r20%\n\ndone\r\n';
    const rates = '7\t"A\\B"\t12  \n\tTotal\t12';
    const question = {
      lane: 'repository', question: 'How did the build end, and what was the total?',
      paths: ['build.log', 'rates.tsv', 'empty.txt'],
    } as const;
    const inputs = new Map<string, string>();

    writeFileSync(join(cwd, 'build.log'), log);
    writeFileSync(join(cwd, 'rates.tsv'), rates);
    writeFileSync(join(cwd, 'empty.txt'), '');
    const findings = await research(cwd, { id: 'lines', plan: PLAN, questions: [question] },
      (stage) => {
        inputs.set(stage.label, stage.input);
        const replies = {
          gather: { complete: true, claims: [
            { claim: 'Ends done', path: 'build.log', line: 2, endLine: 4,
              excerpt: '10%\r20%\n\ndone' },
            { claim: 'Ends with a line break', path: 'build.log', line: 4, endLine: 5,
              excerpt: 'done\n' },
            { claim: 'Lists A', path: 'rates.tsv', line: 1, endLine: 2, excerpt: rates },
            { claim: 'Totals 12', path: 'rates.tsv', line: 2, endLine: 2,
              excerpt: '\tTotal\t12' },
          ] },
          verify: { evidence: 'Shown: build.log:4 done\nVerdict: supported' },
          completeness: { followUps: [] },
        };

        return Promise.resolve({ thread: stage.label, reply: replies[stage.mode] });
      });

    assert.deepEqual(JSON.parse(inputs.get('gather-repo:Q1') ?? ''), {
      question: 'How did the build end, and what was the total?',
      sources: [
        { path: 'build.log', lines: ['1\tstart', '2\t10%\r20%', '3\t', '4\tdone', '5\t'] },
        { path: 'rates.tsv', lines: ['1\t7\t"A\\B"\t12  ', '2\t\tTotal\t12'] },
        { path: 'empty.txt', lines: ['1\t'] },
      ],
    });
    assert.deepEqual(findings.map((finding) => finding.outcome),
      ['verified', 'verified', 'verified', 'verified']);
    assert.deepEqual(JSON.parse(inputs.get('verify-repo:Q1.C1') ?? ''), {
      claim: 'Ends done', path: 'build.log', line: 2, endLine: 4, source: log,
      related: [{ path: 'rates.tsv', text: rates }, { path: 'empty.txt', text: '' }],
    });
  });

test('a completed question cannot be reopened by a paraphrase or a changed source list', () => {
  const allowed = ['src/words.ts', 'other.ts'];
  const coverage = [
    { ...QUESTION, paths: allowed, id: 'Q1', unresolved: false },
    { ...QUESTION, id: 'Q2', question: 'Which parameter?', unresolved: true },
    { ...QUESTION, paths: ['other.ts'], id: 'Q3', unresolved: true },
  ];
  const extra = { ...QUESTION, from: 'Q2', question: 'Which parameter type?' };

  assert.deepEqual(followUps({ followUps: [
    { ...QUESTION, from: 'Q1', question: 'Name the export' },
    { ...extra, paths: ['other.ts'] }, { ...extra, question: ' Which export?' },
    extra, { ...extra, question: 'Which parameter type?  ' },
    { ...extra, from: 'Q3', paths: ['other.ts'] },
  ] }, allowed, coverage), allowed.map((path) => ({ question: extra.question, paths: [path] })));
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
      reply: { evidence: 'Shown: src/words.ts:2 return words;\nVerdict: supported' } });
  });

  assert.equal(found.outcome, 'verified');
  const uncited = await checkClaim(snapshot, check, () => Promise.resolve({
    thread: 'second', reply: { evidence: 'Shown: ok\nVerdict: supported' },
  }));

  assert.equal(uncited.outcome, 'undecided');
  const partial = { ...CLAIM, excerpt: 'words' };
  const wrong = await checkClaim(snapshot, { ...check, claim: partial },
    () => Promise.reject(new Error('partial evidence')));

  assert.equal(wrong.outcome, 'undecided');
  assert.equal(citations({ claims: [CLAIM, CLAIM] }).claims.length, 1);
});

test('a CRLF source verifies an excerpt of two lines quoted with LF at its own lines',
  async (t) => {
    const { cwd } = makeLab(t);
    const source = 'export function firstLetters(words: string[]) {\r\n  return words;\r\n}\r\n';
    const question = { ...QUESTION, paths: ['src/crlf.ts'] };
    const claim = {
      ...CLAIM, path: 'src/crlf.ts', line: 1, endLine: 2,
      excerpt: 'export function firstLetters(words: string[]) {\n  return words;',
    };
    const inputs: string[] = [];

    writeFileSync(join(cwd, 'src/crlf.ts'), source);
    const found = await checkClaim(sources(cwd, question.paths),
      { question, claim, label: 'check', gatherer: 'reader' }, (stage) => {
        inputs.push(stage.input);

        return Promise.resolve({ thread: 'independent',
          reply: { evidence: 'Shown: src/crlf.ts:2 return words;\nVerdict: supported' } });
      });

    assert.equal(found.outcome, 'verified');
    assert.equal(found.source, 'src/crlf.ts:1');
    assert.equal(inputs[0]?.includes(JSON.stringify(source)), true);
  });

test('an LF source verifies an excerpt of two lines quoted with CRLF', async (t) => {
  const { cwd } = makeLab(t);
  const claim = {
    ...CLAIM, line: 1, endLine: 2,
    excerpt: 'export function firstLetters(words: string[]) {\r\n  return words;',
  };
  const found = await checkClaim(sources(cwd, QUESTION.paths),
    { question: QUESTION, claim, label: 'check', gatherer: 'reader' },
    () => Promise.resolve({ thread: 'independent',
      reply: { evidence: 'Shown: src/words.ts:2 return words;\nVerdict: supported' } }));

  assert.equal(found.outcome, 'verified');
});

test('a CRLF source refuses an excerpt quoted one line off', async (t) => {
  const { cwd } = makeLab(t);
  const question = { ...QUESTION, paths: ['src/crlf.ts'] };
  const claim = { ...CLAIM, path: 'src/crlf.ts', line: 1, endLine: 1 };

  writeFileSync(join(cwd, 'src/crlf.ts'), 'const a = 1;\r\nreturn words;\r\n');
  const found = await checkClaim(sources(cwd, question.paths),
    { question, claim, label: 'check', gatherer: 'reader' },
    () => Promise.reject(new Error('must not verify a shifted excerpt')));

  assert.equal(found.outcome, 'undecided');
});

test('an excerpt that keeps the shown line number is refused', async (t) => {
  const { cwd } = makeLab(t);
  const question = { ...QUESTION, paths: ['rates.tsv'] };
  const claim = { ...CLAIM, path: 'rates.tsv', excerpt: '2\t8\tblue' };

  writeFileSync(join(cwd, 'rates.tsv'), '7\tred\n8\tblue');
  const found = await checkClaim(sources(cwd, question.paths),
    { question, claim, label: 'check', gatherer: 'reader' },
    () => Promise.reject(new Error('must not verify a copied line number')));

  assert.equal(found.outcome, 'undecided');
});

test('an excerpt from another file of the question is refused', async (t) => {
  const { cwd } = makeLab(t);
  const question = { ...QUESTION, paths: ['defaults.ini', 'local.ini'] };
  const claim = {
    ...CLAIM, path: 'defaults.ini', line: 1, endLine: 1, excerpt: 'port=443',
  };

  writeFileSync(join(cwd, 'defaults.ini'), 'port=80');
  writeFileSync(join(cwd, 'local.ini'), 'port=443');
  const found = await checkClaim(sources(cwd, question.paths),
    { question, claim, label: 'check', gatherer: 'reader' },
    () => Promise.reject(new Error('must not verify a line of another file')));

  assert.equal(found.outcome, 'undecided');
});

const PAGE = 'https://example.org/releases';
const OPEN = { kind: 'open', url: PAGE } as const;
const SEARCH = { kind: 'search', query: 'release' } as const;
const POSITIVE = { evidence: `Shown: ${ PAGE } released\nVerdict: supported` } as const;

async function webEvidence(cwd: string, verifier: object, voters: readonly string[]) {
  const plan = scope(cwd, { plan: PLAN, questions: [
    QUESTION, { ...QUESTION, question: 'Which name?' }, { lane: 'web', question: 'Released?' },
  ] });
  const calls: string[] = [];
  const answers = new Map([
    ['gather-web:Q3', { actions: [OPEN], reply: { claims: [{ claim: 'Released', url: PAGE }] } }],
    ['verify-web:Q3.C1', { reply: POSITIVE, ...verifier }],
  ]);
  const findings = await research(cwd, plan, (stage) => {
    const { label } = stage;

    if (label.startsWith('search-web:')) {
      const thread = voters[calls.length];

      calls.push(label);

      return Promise.resolve({ thread: thread ?? label,
        actions: thread === undefined ? [] : [SEARCH],
        reply: { ...POSITIVE, actions: [SEARCH] } });
    }

    return Promise.resolve({ thread: label, ...answers.get(label)
      ?? { reply: { claims: [], followUps: [] } } });
  });

  return { outcome: findings.at(-1)?.outcome, votes: calls.length };
}

test('a gatherer open and a verifier claim of an open cannot stand in for a page', async (t) => {
  const { cwd } = makeLab(t);
  const reply = { ...POSITIVE, actions: [OPEN], opened: true };

  assert.deepEqual(await webEvidence(cwd, { reply }, ['one']),
    { outcome: 'undecided', votes: 3 });
});

test('opening a different page requires three searches even after two agree', async (t) => {
  const { cwd } = makeLab(t);
  const actions = [{ kind: 'open', url: `${ PAGE }/other` }];

  assert.deepEqual(await webEvidence(cwd, { actions }, ['one', 'two']),
    { outcome: 'verified', votes: 3 });
});

test('one conversation cannot supply two search votes', async (t) => {
  const { cwd } = makeLab(t);

  await assert.rejects(webEvidence(cwd, {}, ['same', 'same', 'other']), /fresh/);
});

test('a negative page verdict stands without a search vote', async (t) => {
  const { cwd } = makeLab(t);
  const reply = { evidence: `Not shown: ${ PAGE } release\nVerdict: unsupported` };

  assert.deepEqual(await webEvidence(cwd, { reply, actions: [OPEN] }, []),
    { outcome: 'not supported', votes: 0 });
});

test('an opened page with a conflicting verdict stays undecided', async (t) => {
  const { cwd } = makeLab(t);
  const reply = { evidence: `Not shown: ${ PAGE } release\nVerdict: supported` };

  assert.deepEqual(await webEvidence(cwd, { reply, actions: [OPEN] }, ['one', 'two']),
    { outcome: 'undecided', votes: 0 });
});

test('a quoted verdict leaves the page undecided', async (t) => {
  const { cwd } = makeLab(t);
  const reply = {
    evidence: `Shown: ${ PAGE } released\n> Verdict: unsupported\nVerdict: supported`,
  };

  assert.deepEqual(await webEvidence(cwd, { reply, actions: [OPEN] }, []),
    { outcome: 'undecided', votes: 0 });
});

test('a negative verdict citing another page stays undecided', async (t) => {
  const { cwd } = makeLab(t);
  const reply = { evidence: 'Not shown: https://example.org/other date\nVerdict: unsupported' };

  assert.deepEqual(await webEvidence(cwd, { reply, actions: [OPEN] }, []),
    { outcome: 'undecided', votes: 0 });
});

test('web research IDs preserve spaces in literals', (t) => {
  const { cwd } = makeLab(t);
  const id = (question: string) => scope(cwd, { plan: PLAN, questions: [
    QUESTION, { ...QUESTION, question: 'Which name?' }, { lane: 'web', question },
  ] }).id;

  assert.notEqual(id('Accepts "a b"?'), id('Accepts "a  b"?'));
});
