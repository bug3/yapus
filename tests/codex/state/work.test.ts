import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { promisify } from 'node:util';
import { projectIdentity } from '../../../hooks/shared/history/project-identity.ts';
import { treeStamp } from '../../../hooks/shared/history/tree-stamp.ts';
import {
  claimWork, openWork, updateWork, workRecord,
} from '../../../hooks/shared/history/work-record.ts';
import { makeLab } from '../fixtures/make-lab.ts';

function setup(t: TestContext) {
  const lab = makeLab(t);
  const project = projectIdentity(lab.cwd, lab.env);
  const store = { base: lab.root, project: project.id };
  const stamp = treeStamp(project, lab.env);
  const source = { client: 'claude', session: 'source', line: 1 } as const;
  const point = {
    source, task: 'ttl', decisions: ['2026-12:1'], summary: 'test passed', next: 'cleanup',
  };
  const work = openWork(store, point, { stamp, remaining: 1 });
  const owner = { ...source, id: work.id, generation: work.generation };

  return { work, store, owner, stamp };
}

test('two processes claiming a released generation produce exactly one owner', async (t) => {
  const { store, work, owner } = setup(t);
  const script = join(import.meta.dirname, 'claim/main.ts');
  const attempt = (session: string) => promisify(execFile)(process.execPath, [
    script, store.base, store.project, work.id, session,
  ], { timeout: 5000 });

  assert.equal(updateWork(store, owner, { released: true }), true);
  const claims = await Promise.all([attempt('one'), attempt('two')]);

  assert.deepEqual(claims.map((claim) => claim.stdout).sort(), ['owner', 'read-only']);
  assert.equal(workRecord(store, work.id).generation, 2);
  assert.equal(updateWork(store, owner, { remaining: 0 }), false);
  assert.equal(workRecord(store, work.id).remaining, 1);
  assert.deepEqual(workRecord(store, work.id).point.decisions, ['2026-12:1']);
});

test('a running writer blocks release and transfer and a new task has its own identity', (t) => {
  const { store, work, owner, stamp } = setup(t);
  const session = { client: 'codex', session: 'next' } as const;

  assert.equal(updateWork(store, owner, { processes: [process.pid] }), true);
  assert.equal(updateWork(store, owner, { released: true }), false);
  assert.equal(claimWork(store, work, { session, stamp }), undefined);
  assert.equal(updateWork(store, owner, { remaining: 2 }), false);
  assert.notEqual(openWork(store, { ...work.point, task: 'another' }, { stamp }).id, work.id);
});
