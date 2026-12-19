import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { appendDecisionRow } from '../../../hooks/shared/decisions/append-decision-row.ts';
import { continueWork } from '../../../hooks/shared/handoff/continue-work.ts';
import { searchSessions } from '../../../hooks/shared/handoff/search-sessions.ts';
import { projectIdentity } from '../../../hooks/shared/history/project-identity.ts';
import { listWork } from '../../../hooks/shared/history/work-record.ts';
import {
  getHarnessDirectory,
  getSessionPath,
} from '../../../hooks/shared/sessions/get-session-path.ts';
import { runGit } from '../../helpers/run-git.ts';
import { makeLab } from '../fixtures/make-lab.ts';

const FIRST = '2026-12-01T10:00:00Z';
const LAST = '2026-12-01T11:00:00Z';

test('a checkpoint keeps its own plan, decision and prompt through later topics and handoffs',
  (t) => {
    const { root, cwd, env } = makeLab(t);
    const base = join(root, 'home/.yapus');
    const store = { base, project: projectIdentity(cwd, env).id };
    const owner = { client: 'claude', session: 'old', remaining: 1, cwd, env } as const;
    const next = { ...owner, client: 'codex', session: 'recent' } as const;
    const source = getSessionPath(getHarnessDirectory(cwd, 'claude'), 'old', FIRST);
    const target = getSessionPath(getHarnessDirectory(cwd, 'codex'), 'recent', FIRST);
    const id = appendDecisionRow(join(root, 'home/.yapus/user-data/decisions'), {
      kind: 'typed', session: 'old', project: cwd, question: 'method', quote: 'cache',
      choice: 'expiration', quoteTime: FIRST,
    }, FIRST);
    const plan = '2026-12/cache';
    const initial = [
      { time: FIRST, prompt: 'cache' },
      { time: FIRST, plan, file: 'plan.md' },
      { time: LAST, prompt: 'unrelated' },
      { time: LAST, plan: '2026-12/unrelated', file: 'plan.md' },
    ];

    for (const topic of [plan, '2026-12/unrelated']) {
      const file = join(cwd, '.yapus/plans', topic, 'plan.md');

      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, topic);
    }

    mkdirSync(dirname(source), { recursive: true });
    writeFileSync(source, initial.map((line) => JSON.stringify(line)).join('\n'));
    const row = { client: 'codex', session: 'recent' };
    const replies = [
      { ...row, time: FIRST, prompt: 'keep working' },
      { ...row, time: LAST, prompt: 'unrelated second topic' },
    ];

    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, replies.map((line) => JSON.stringify(line)).join('\n'));
    continueWork(owner, ['checkpoint', 'ttl', '1', 'changed', 'test', id]);
    const [work] = listWork(store);

    assert.ok(work !== undefined);
    assert.equal(work.point.plan, plan);
    assert.equal(searchSessions(cwd, { query: 'expiration' }, env)[0]?.work?.id, work.id);
    continueWork(owner, ['release', work.id, '1']);
    continueWork(next, ['claim', 'claude', 'old']);
    const show = () => continueWork({ ...owner, session: 'third' }, ['show', 'codex', 'recent']);

    assert.doesNotMatch(show(), /unrelated/);
    continueWork(next, ['checkpoint', 'ttl', '1', 'tested', 'finish']);
    assert.match(show(), /keep working/);
    assert.doesNotMatch(show(), /unrelated/);
    assert.equal(listWork(store)[0]?.point.plan, plan);
    writeFileSync(target, JSON.stringify({ ...row, time: FIRST, prompt: 'changed in place' }));
    assert.throws(show, /No matching/);
  });

test('a Claude checkpoint in a linked worktree signs and claims the plan of that worktree',
  (t) => {
    const { root, cwd, env } = makeLab(t);
    const side = join(root, 'side');

    runGit(['worktree', 'add', '-q', '-b', 'side', side], cwd);
    const store = { base: join(root, 'home/.yapus'), project: projectIdentity(side, env).id };
    const owner = { client: 'claude', session: 'old', cwd: side, env } as const;
    const next = { client: 'codex', session: 'recent', cwd: side, env } as const;
    const plan = join(side, '.yapus/plans/2026-12/cache/plan.md');
    const log = getSessionPath(getHarnessDirectory(side, 'claude'), 'old', FIRST);

    mkdirSync(dirname(plan), { recursive: true });
    writeFileSync(plan, 'cache plan');
    mkdirSync(dirname(log), { recursive: true });
    writeFileSync(log, [
      { time: FIRST, prompt: 'cache' }, { time: FIRST, plan: '2026-12/cache', file: 'plan.md' },
    ].map((line) => JSON.stringify(line)).join('\n'));
    continueWork(owner, ['checkpoint', 'ttl', '1', 'changed', 'test']);
    const [work] = listWork(store);

    assert.equal(work?.point.plan, '2026-12/cache');
    continueWork(owner, ['release', work.id, '1']);
    assert.match(continueWork(next, ['claim', 'claude', 'old']), /"generation":2/);
  });

test('a claim from the top level takes a plan a session in a subdirectory signed', (t) => {
  const { root, cwd, env } = makeLab(t);
  const sub = join(cwd, 'pkg');
  const store = { base: join(root, 'home/.yapus'), project: projectIdentity(cwd, env).id };
  const owner = { client: 'claude', session: 'old', cwd: sub, env } as const;
  const next = { client: 'codex', session: 'recent', cwd, env } as const;
  const plan = join(sub, '.yapus/plans/2026-12/cache/plan.md');
  const log = getSessionPath(getHarnessDirectory(sub, 'claude'), 'old', FIRST);
  const id = appendDecisionRow(join(root, 'home/.yapus/user-data/decisions'), {
    kind: 'typed', session: 'old', project: sub, question: 'method', quote: 'cache',
    choice: 'expiration', quoteTime: FIRST,
  }, FIRST);

  mkdirSync(dirname(plan), { recursive: true });
  writeFileSync(plan, 'cache plan');
  mkdirSync(dirname(log), { recursive: true });
  writeFileSync(log, [
    { time: FIRST, prompt: 'cache' }, { time: FIRST, plan: '2026-12/cache', file: 'plan.md' },
  ].map((line) => JSON.stringify(line)).join('\n'));
  continueWork(owner, ['checkpoint', 'ttl', '1', 'changed', 'test', id]);
  const [work] = listWork(store);

  assert.equal(work?.point.plan, '2026-12/cache');
  continueWork(owner, ['release', work.id, '1']);
  assert.match(continueWork(next, ['claim', 'claude', 'old']), /"generation":2/);
});

// Session old at the top level checkpoints ttl with no plan and releases it;
// session later, opened in pkg, holds a log that links a plan signed there.
function laterPlan(t: TestContext) {
  const { root, cwd, env } = makeLab(t);
  const sub = join(cwd, 'pkg');
  const store = { base: join(root, 'home/.yapus'), project: projectIdentity(cwd, env).id };
  const owner = { client: 'claude', session: 'old', cwd, env } as const;
  const plan = join(sub, '.yapus/plans/2026-12/cache/plan.md');
  const source = getSessionPath(getHarnessDirectory(cwd, 'claude'), 'old', FIRST);
  const log = getSessionPath(getHarnessDirectory(sub, 'claude'), 'later', LAST);

  mkdirSync(dirname(source), { recursive: true });
  writeFileSync(source, JSON.stringify({ time: FIRST, prompt: 'cache' }));
  mkdirSync(dirname(plan), { recursive: true });
  writeFileSync(plan, 'cache plan');
  mkdirSync(dirname(log), { recursive: true });
  writeFileSync(log, [
    { time: LAST, prompt: 'plan it' }, { time: LAST, plan: '2026-12/cache', file: 'plan.md' },
  ].map((line) => JSON.stringify(line)).join('\n'));
  continueWork(owner, ['checkpoint', 'ttl', '1', 'changed', 'plan']);
  const [work] = listWork(store);

  assert.ok(work !== undefined);
  continueWork(owner, ['release', work.id, '1']);

  return {
    root, sub, store, work, later: { client: 'claude', session: 'later', cwd: sub, env } as const,
    next: { client: 'codex', session: 'recent', cwd, env } as const,
  };
}

test('a claim through the first session takes a plan a later session signed in a subdirectory',
  (t) => {
    const { root, sub, store, work, later, next } = laterPlan(t);
    const id = appendDecisionRow(join(root, 'home/.yapus/user-data/decisions'), {
      kind: 'typed', session: 'later', project: sub, question: 'method', quote: 'cache',
      choice: 'expiration', quoteTime: LAST,
    }, LAST);

    continueWork(later, ['claim', 'claude', 'old']);
    continueWork(later, ['checkpoint', 'ttl', '1', 'planned', 'build', id]);
    continueWork(later, ['release', work.id, '2']);
    assert.equal(listWork(store)[0]?.point.plan, '2026-12/cache');
    assert.match(continueWork(next, ['claim', 'claude', 'old']), /"generation":3/);
  });

// A limit the person keeps until a record names such a root: no record names
// a subdirectory whose session wrote no decision row, so no root holds its plan.
test('a claim from the top level refuses a plan signed in an unrecorded subdirectory', (t) => {
  const { store, work, later, next } = laterPlan(t);

  continueWork(later, ['claim', 'claude', 'old']);
  continueWork(later, ['checkpoint', 'ttl', '1', 'planned', 'build']);
  continueWork(later, ['release', work.id, '2']);
  assert.equal(listWork(store)[0]?.point.plan, '2026-12/cache');
  assert.match(continueWork(next, ['show', 'claude', 'old']), new RegExp(`"work":"${ work.id }"`));
  assert.throws(() => continueWork(next, ['claim', 'claude', 'old']),
    /^Error: Missing or moved plan\. Verify the checkpoint$/);
});

test('a claim verifies the signed plan.md where it was linked past a later topic file', (t) => {
  const { root, cwd, env } = makeLab(t);
  const side = join(root, 'side');

  runGit(['worktree', 'add', '-q', '-b', 'side', side], cwd);
  const store = { base: join(root, 'home/.yapus'), project: projectIdentity(side, env).id };
  const owner = { client: 'claude', session: 'old', cwd: side, env } as const;
  const next = { client: 'codex', session: 'recent', cwd: side, env } as const;
  const plan = join(side, '.yapus/plans/2026-12/cache/plan.md');
  const log = getSessionPath(getHarnessDirectory(side, 'claude'), 'old', FIRST);
  const reply = getSessionPath(getHarnessDirectory(cwd, 'codex'), 'recent', LAST);

  mkdirSync(dirname(plan), { recursive: true });
  writeFileSync(plan, 'cache plan');
  mkdirSync(dirname(log), { recursive: true });
  writeFileSync(log, [
    { time: FIRST, prompt: 'cache' }, { time: FIRST, plan: '2026-12/cache', file: 'plan.md' },
  ].map((line) => JSON.stringify(line)).join('\n'));
  mkdirSync(dirname(reply), { recursive: true });
  writeFileSync(reply, [
    { time: LAST, client: 'codex', session: 'recent', prompt: 'research' },
    { time: LAST, plan: '2026-12/cache', file: 'research.md' },
  ].map((line) => JSON.stringify(line)).join('\n'));
  continueWork(owner, ['checkpoint', 'ttl', '1', 'changed', 'test']);
  const [work] = listWork(store);

  assert.ok(work !== undefined);
  continueWork(owner, ['release', work.id, '1']);
  continueWork(next, ['claim', 'claude', 'old']);
  continueWork(next, ['checkpoint', 'ttl', '1', 'researched', 'build']);
  continueWork(next, ['release', work.id, '2']);
  assert.match(continueWork({ ...owner, session: 'third' }, ['claim', 'codex', 'recent']),
    /"generation":3/);
});

test('a checkpoint keeps its earlier plan when a later prompt links only a topic file', (t) => {
  const { root, cwd, env } = makeLab(t);
  const store = { base: join(root, 'home/.yapus'), project: projectIdentity(cwd, env).id };
  const owner = { client: 'claude', session: 'old', cwd, env } as const;
  const plan = join(cwd, '.yapus/plans/2026-12/cache/plan.md');
  const log = getSessionPath(getHarnessDirectory(cwd, 'claude'), 'old', FIRST);

  mkdirSync(dirname(plan), { recursive: true });
  writeFileSync(plan, 'cache plan');
  mkdirSync(dirname(log), { recursive: true });
  writeFileSync(log, [
    { time: FIRST, prompt: 'cache' }, { time: FIRST, plan: '2026-12/cache', file: 'plan.md' },
    { time: LAST, prompt: 'notes' }, { time: LAST, plan: '2026-12/notes', file: 'agreement.md' },
  ].map((line) => JSON.stringify(line)).join('\n'));
  continueWork(owner, ['checkpoint', 'ttl', '1', 'planned', 'agree']);
  continueWork(owner, ['checkpoint', 'ttl', '3', 'agreed', 'build']);

  assert.equal(listWork(store)[0]?.point.plan, '2026-12/cache');
});

test('a stray file or a mixed session cannot be mistaken for an original Claude log', (t) => {
  const { cwd, env } = makeLab(t);
  const path = getSessionPath(getHarnessDirectory(cwd, 'codex'), 'right', FIRST);

  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(join(dirname(path), 'notes_old.jsonl'),
    JSON.stringify({ time: FIRST, prompt: 'stray' }));
  writeFileSync(path, [
    { time: FIRST, client: 'codex', session: 'right', prompt: 'safe' },
    { time: LAST, client: 'codex', session: 'other', prompt: 'unrelated' },
  ].map((line) => JSON.stringify(line)).join('\n'));
  assert.deepEqual(searchSessions(cwd, { query: 'unrelated' }, env), []);
  assert.deepEqual(searchSessions(cwd, { query: 'stray' }, env), []);
  assert.equal(searchSessions(cwd, { query: 'safe' }, env).length, 1);
});

// Session old signs the plan of the linked worktree side and releases it;
// Codex session recent claims it, links the plan.md of the primary checkout,
// writes both copies as given and releases with no checkpoint.
function copiedPlan(t: TestContext, copies: { side: string; primary: string }) {
  const { root, cwd, env } = makeLab(t);
  const side = join(root, 'side');

  runGit(['worktree', 'add', '-q', '-b', 'side', side], cwd);
  const store = { base: join(root, 'home/.yapus'), project: projectIdentity(side, env).id };
  const owner = { client: 'claude', session: 'old', cwd: side, env } as const;
  const next = { client: 'codex', session: 'recent', cwd: side, env } as const;
  const paths = {
    side: join(side, '.yapus/plans/2026-12/cache/plan.md'),
    primary: join(cwd, '.yapus/plans/2026-12/cache/plan.md'),
  };
  const log = getSessionPath(getHarnessDirectory(side, 'claude'), 'old', FIRST);
  const reply = getSessionPath(getHarnessDirectory(cwd, 'codex'), 'recent', LAST);

  mkdirSync(dirname(paths.side), { recursive: true });
  writeFileSync(paths.side, 'cache plan');
  mkdirSync(dirname(log), { recursive: true });
  writeFileSync(log, [
    { time: FIRST, prompt: 'cache' }, { time: FIRST, plan: '2026-12/cache', file: 'plan.md' },
  ].map((line) => JSON.stringify(line)).join('\n'));
  continueWork(owner, ['checkpoint', 'ttl', '1', 'changed', 'test']);
  const [work] = listWork(store);

  assert.ok(work !== undefined);
  continueWork(owner, ['release', work.id, '1']);
  continueWork(next, ['claim', 'claude', 'old']);
  mkdirSync(dirname(reply), { recursive: true });
  writeFileSync(reply, [
    { time: LAST, client: 'codex', session: 'recent', prompt: 'edit the plan' },
    { time: LAST, plan: '2026-12/cache', file: 'plan.md' },
  ].map((line) => JSON.stringify(line)).join('\n'));
  mkdirSync(dirname(paths.primary), { recursive: true });
  writeFileSync(paths.primary, copies.primary);
  writeFileSync(paths.side, copies.side);
  continueWork(next, ['release', work.id, '2']);

  return { paths, work: work.id, third: { ...owner, session: 'third' } };
}

test('a claim takes the signed copy of a plan a later session edited elsewhere and names it',
  (t) => {
    const { paths, work, third } = copiedPlan(t, { side: 'cache plan', primary: 'edited plan' });

    assert.deepEqual(JSON.parse(continueWork(third, ['claim', 'codex', 'recent'])), {
      work, generation: 3, retest: true, remaining: 'unknown', plan: paths.side,
    });
  });

test('a claim whose plan copies all differ from the signed plan is refused and names them',
  (t) => {
    const { paths, third } = copiedPlan(t, { side: 'side edit', primary: 'primary edit' });

    assert.throws(() => continueWork(third, ['claim', 'codex', 'recent']), {
      message: `The plan changed. No copy matches the checkpoint: ${ paths.primary }, `
        + `${ paths.side }. Reconcile before taking ownership`,
    });
  });
