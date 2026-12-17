import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { appendDecisionRow } from '../../../hooks/shared/decisions/append-decision-row.ts';
import { type Current, continueWork } from '../../../hooks/shared/handoff/continue-work.ts';
import { readIntent } from '../../../hooks/shared/handoff/read-intent.ts';
import { searchSessions } from '../../../hooks/shared/handoff/search-sessions.ts';
import { projectIdentity } from '../../../hooks/shared/history/project-identity.ts';
import { listWork } from '../../../hooks/shared/history/work-record.ts';
import { getSessionPath } from '../../../hooks/shared/sessions/get-session-path.ts';
import { runGit } from '../../helpers/run-git.ts';
import { makeLab } from '../fixtures/make-lab.ts';

const PROJECT = '1f9566f2-9045-423c-8326-07e67b8aa5df';
const SESSION = 'bcfc0480-a925-4e0b-8873-8c7c8be351de';
const TIME = '2026-12-01T10:00:00Z';

// A decision row of a Claude Code session names the directory the session
// opened in, as its capture hook writes it.
function recordDecision(root: string, project: string, session: string): void {
  appendDecisionRow(join(root, 'claude/.yapus/decisions'), {
    kind: 'typed', project, session, question: 'ttl', quote: '10', choice: '10', quoteTime: TIME,
  }, TIME);
}

function writeLog(root: string, session: string, prompts: readonly string[]): void {
  const path = getSessionPath(root, session, TIME);

  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, prompts.map((prompt) => JSON.stringify({ time: TIME, prompt })).join('\n'));
}

test('prefers an explicitly named source session over an earlier task UUID', () => {
  const english = `Task ${ PROJECT }. Continue Claude session ${ SESSION }`;
  const turkish = `İş ${ PROJECT }, Codex oturum kimliği: ${ SESSION } ile devam`;

  assert.deepEqual(readIntent(english), { client: 'claude', id: SESSION });
  assert.deepEqual(readIntent(turkish), { client: 'codex', id: SESSION });
  assert.deepEqual(readIntent(`Continue ${ SESSION }`), { id: SESSION });
});

test('does not automatically select between two possible session ids', () => {
  assert.equal(readIntent(`Continue ${ PROJECT } or ${ SESSION }`), undefined);
  assert.equal(readIntent(`Continue Claude session ${ SESSION } or ${ PROJECT }`), undefined);
  assert.equal(readIntent(`Codex oturum ${ SESSION } veya ${ PROJECT } ile devam`), undefined);
  assert.deepEqual(readIntent(`Continue Claude session ${ SESSION } for task ${ PROJECT }`),
    { client: 'claude', id: SESSION });
  const either = (id: string) => readIntent(`Continue Claude session old-cache or ${ id }`);

  assert.equal(either('new-cache'), undefined);
  assert.equal(readIntent('Continue Claude session old-cache, new-cache'), undefined);
  assert.equal(readIntent('Continue Claude session identity-cache')?.id, 'identity-cache');
  assert.equal(either('thread ID: new-cache'), undefined);
  assert.equal(either('session new-cache'), undefined);
  assert.deepEqual(readIntent('Continue Claude session old-cache'), {
    client: 'claude', id: 'old-cache',
  });
});

test('does not turn the future work list into a suspended conversation', (t) => {
  const lab = makeLab(t);

  const work = join(lab.cwd, '.yapus/memory/work');

  mkdirSync(work, { recursive: true });
  writeFileSync(join(work, 'planned.md'), 'planned');
  assert.deepEqual(searchSessions(lab.cwd, { client: 'claude', query: 'planned' }, lab.env), []);
});

// One session checkpoints the first task, releases it and checkpoints the
// second task, so two works carry the two tasks.
function twoWorks(t: TestContext, first: string, second: string): {
  next: Current; ids: string[]; opened: string;
} {
  const { root, cwd, env } = makeLab(t);
  const store = { base: join(root, 'home/.yapus'), project: projectIdentity(cwd, env).id };
  const owner = { client: 'claude', session: 'old', cwd, env } as const;

  writeLog(cwd, 'old', ['cache expiry', 'cache expiry again']);
  continueWork(owner, ['checkpoint', first, '1', 'changed', 'test']);
  const [opened] = listWork(store);

  assert.ok(opened !== undefined);
  continueWork(owner, ['release', opened.id, '1']);
  continueWork(owner, ['checkpoint', second, '2', 'changed again', 'test']);
  const ids = listWork(store).map(({ id }) => id);

  assert.equal(ids.length, 2);

  return { next: { client: 'codex', session: 'next', cwd, env }, ids, opened: opened.id };
}

test('a claim whose task matches two works is refused and lists both work ids', (t) => {
  const { next, ids } = twoWorks(t, 'ttl', 'ttl');

  assert.throws(() => continueWork(next, ['claim', 'claude', 'old', 'ttl']),
    new RegExp(`works ${ ids.join(', ') }`));
});

test('a show whose task matches two works is refused and lists both work ids', (t) => {
  const { next, ids } = twoWorks(t, 'ttl', 'ttl');

  assert.throws(() => continueWork(next, ['show', 'claude', 'old', 'ttl']),
    new RegExp(`works ${ ids.join(', ') }`));
});

test('a claim whose task is the display of two works and the task of none is refused', (t) => {
  const { next, ids } = twoWorks(t, 'ttl\nin src', 'ttl\nin pkg');

  assert.throws(() => continueWork(next, ['claim', 'claude', 'old', 'ttl']),
    new RegExp(`works ${ ids.join(', ') }`));
});

test('a claim whose task is one work\'s task and another\'s display claims the first', (t) => {
  const { next, opened } = twoWorks(t, 'ttl', 'ttl<');

  assert.match(continueWork(next, ['claim', 'claude', 'old', 'ttl']),
    new RegExp(`"work":"${ opened }","generation":2`));
});

test('a search finds a session logged in a project subdirectory a decision row names', (t) => {
  const { root, cwd, env } = makeLab(t);
  const sub = join(cwd, 'pkg');

  writeLog(sub, 'sub', ['cache expiry']);
  recordDecision(root, sub, 'sub');
  const found = searchSessions(cwd, { client: 'claude', query: 'cache' }, env);

  assert.deepEqual(found.map(({ session, root: log }) => [session, log]), [['sub', sub]]);
});

test('a search reads no unrecorded, outside or nested repository log', (t) => {
  const { root, cwd, env } = makeLab(t);
  const outside = join(root, 'elsewhere');
  const nested = join(cwd, 'vendor');

  writeLog(join(cwd, 'pkg'), 'stray', ['cache expiry']);
  writeLog(outside, 'outside', ['cache expiry']);
  recordDecision(root, outside, 'outside');
  writeLog(nested, 'nested', ['cache expiry']);
  runGit(['init', '--quiet'], nested);
  recordDecision(root, nested, 'nested');
  assert.deepEqual(searchSessions(cwd, { client: 'claude', query: 'cache' }, env), []);
});
