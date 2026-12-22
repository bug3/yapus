import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { dispatch } from '../../../hooks/codex/orchestra/jobs/dispatch.ts';
import { reserve, settle } from '../../../hooks/codex/orchestra/jobs/ledger.ts';
import { policy } from '../../../hooks/codex/orchestra/plans/policy.ts';
import { waves } from '../../../hooks/codex/orchestra/plans/waves.ts';
import { roles } from '../../../hooks/codex/orchestra/roles/roles.ts';
import { shouldShorten } from '../../../hooks/codex/orchestra/worker/should-shorten.ts';
import { SOURCE } from '../../../hooks/codex/package/resolve-plugins.ts';
import { makeLab } from '../fixtures/make-lab.ts';

const TASK = {
  modules: 1, slices: 1, changed: 150, code: 333, failures: 0, files: 1, checks: 1, decided: true,
} as const;

test('binds one Codex role capability to every original agent', () => {
  const files = readdirSync(join(SOURCE, 'plugins/orchestra/agents'))
    .filter((file) => file !== 'codex.md').sort();

  assert.deepEqual(Object.keys(roles).map((name) => `${ name }.md`).sort(), files);
  assert.equal(roles['web-researcher'].mode, 'web');
  assert.deepEqual(Object.entries(roles).flatMap(([name, role]) =>
    role.webSearch === 'disabled' ? [] : [name]), ['web-researcher']);
  assert.equal(roles['web-researcher'].webSearch, 'live');
  assert.equal(roles.finisher.mode, 'folder');
  assert.equal(roles.finisher.timeout, 1800000);
  assert.equal(roles.builder.mode, 'folder');
  assert.equal(roles.builder.timeout, 1800000);
  assert.equal(roles.runner.mode, 'folder-command');
  assert.equal(roles.runner.maxEffort, 'low');
  assert.equal(roles.runner.timeout, 600000);
  assert.equal(roles['diff-reviewer'].mode, 'review');
  assert.equal(roles['diff-reviewer'].timeout, 360000);
  assert.equal(roles['plan-reviewer'].timeout, 360000);
});

test('keeps a decided single check quick and escalates risky work separately', () => {
  assert.equal(policy(TASK).depth, 'quick');
  assert.equal(policy({ ...TASK, risk: true }).review, true);
  assert.equal(policy({ ...TASK, failures: 2 }).depth, 'deep');
  assert.equal(policy({ ...TASK, rework: true }).depth, 'deep');
  assert.equal(policy({ ...TASK, mechanical: true, files: 400 }).delegation, false);
});

test('preserves review and hunt thresholds including the plan directory exception', () => {
  assert.equal(policy(TASK).review, false);
  assert.equal(policy({ ...TASK, changed: 151 }).review, true);
  assert.equal(policy({ ...TASK, changed: 151, planOnly: true }).review, false);
  assert.equal(policy({ ...TASK, slices: 4 }).whole, false);
  assert.equal(policy({ ...TASK, slices: 5 }).whole, true);
  assert.equal(policy({ ...TASK, shared: true }).whole, true);
  assert.equal(policy({ ...TASK, master: true }).planReview, true);
  assert.equal(policy({ ...TASK, modules: 2, deep: true }).planReview, true);
  assert.equal(policy({ ...TASK, bugHunt: true }).hunters, 0);
  assert.equal(policy({ ...TASK, code: 334 }).hunters, 0);
  assert.equal(policy({ ...TASK, code: 334, bugHunt: true }).hunters, 2);
});

test('schedules only independent and disjoint slices together and rejects cycles', () => {
  const a = { id: 'S1', files: ['a.ts'], needs: [] };
  const b = { id: 'S2', files: ['b.ts'], needs: [] };
  const c = { id: 'S3', files: ['a.ts'], needs: [] };
  const d = { id: 'S4', files: ['d.ts'], needs: ['S1'] };

  assert.deepEqual(waves([a, b, c, d]), [['S1', 'S2'], ['S3', 'S4']]);
  assert.throws(() => waves([{ ...a, needs: ['S4'] }, d]), /cycle/);
  assert.throws(() => waves([d]), /dependency/);
  assert.throws(() => waves([{ ...b, files: ['../a.ts'] }]), /path/);
});

test('asks once for shorter text and exempts structured workflow answers', () => {
  assert.equal(shouldShorten('a'.repeat(12000), false, false), false);
  assert.equal(shouldShorten('a'.repeat(12001), false, false), true);
  assert.equal(shouldShorten('a'.repeat(12001), true, false), false);
  assert.equal(shouldShorten('a'.repeat(12001), false, true), false);
});

test('answers the result of a shortened return with its mark', async (t) => {
  const lab = makeLab(t);
  const directory = join(lab.root, 'orchestra');
  const { id } = reserve(directory, {
    role: 'reader', call: 'new', limit: 60, capacity: 2, tree: 'tree', generation: 1,
    paths: ['src/words.ts'],
  });

  settle(directory, id, {
    generation: 1, state: 'completed', verdict: 'DONE', text: 'DONE', shortened: true,
  });
  const reply = await dispatch({
    call: 'result-call', name: 'result', args: { id }, session: 'current', initial: lab.cwd,
    runtime: lab.root, profile: lab.codex, plugin: lab.root, model: '', effort: '',
    mode: '', env: lab.env,
  }, new Map());

  assert.equal(reply.shortened, true);
});

test('refuses a slice id outside the S and digits form when the plan is parsed', () => {
  assert.throws(() => waves([{ id: 'phase-a', files: ['a.ts'], needs: [] }]), {
    message: 'Slice id "phase-a" is not S and a number. Write each slice id as S<n>, such as S1',
  });
  assert.throws(() => waves([{ id: 's1', files: ['a.ts'], needs: [] }]), /"s1" is not S/);
  assert.throws(() => waves([{ id: 'S1a', files: ['a.ts'], needs: [] }]), /"S1a" is not S/);
  assert.deepEqual(waves([{ id: 'S12', files: ['a.ts'], needs: [] }]), [['S12']]);
});

test('refuses a slice id longer than 128 characters when the plan is parsed', () => {
  const longest = `S${ '1'.repeat(127) }`;

  assert.throws(() => waves([{ id: `${ longest }1`, files: ['a.ts'], needs: [] }]), /is not S/);
  assert.deepEqual(waves([{ id: longest, files: ['a.ts'], needs: [] }]), [[longest]]);
});

test('names a missing dependency, not the id form, when a slice needs an undeclared slice', () => {
  assert.throws(() => waves([{ id: 'S2', files: ['a.ts'], needs: ['S1'] }]), {
    message: 'Invalid slice identity or missing dependency',
  });
});
