import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { readIntent } from '../../../hooks/shared/handoff/read-intent.ts';
import { searchSessions } from '../../../hooks/shared/handoff/search-sessions.ts';
import { makeLab } from '../fixtures/make-lab.ts';

const PROJECT = '1f9566f2-9045-423c-8326-07e67b8aa5df';
const SESSION = 'bcfc0480-a925-4e0b-8873-8c7c8be351de';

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
