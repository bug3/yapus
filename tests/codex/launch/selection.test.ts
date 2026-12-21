import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, symlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test, type TestContext } from 'node:test';
import {
  rolePreferences, selectWorker, verifyAccount,
} from '../../../hooks/codex/orchestra/roles/select-worker.ts';
import { verifySelection } from '../../../hooks/codex/orchestra/worker/matches-provider.ts';
import { writeRecord } from '../../../hooks/shared/files/write-record.ts';
import { codexStateRoot } from '../../../hooks/shared/store/layout/machine-store.ts';
import { makeLab } from '../fixtures/make-lab.ts';

function setup(t: TestContext) {
  const lab = makeLab(t);
  const parent = { model: 'parent', effort: 'persistent', profile: lab.codex, env: lab.env };
  const path = join(codexStateRoot(lab.env), 'global', 'orchestra', 'codex-roles.json');
  const preferences = {
    format: 1, profile: lab.codex, parent: 'parent',
    roles: { reader: { model: 'reader-model', effort: 'high' } },
  };

  return { parent, env: lab.env, path, preferences };
}

test('selects an approved Reader only for its own profile, model and sufficient effort', (t) => {
  const { parent, path, preferences } = setup(t);

  assert.deepEqual(selectWorker(parent, 'reader'), { model: 'parent', effort: 'high' });
  writeRecord(path, preferences);
  assert.deepEqual(selectWorker(parent, 'reader'), { model: 'reader-model', effort: 'high' });
  assert.deepEqual(selectWorker(parent, 'diff-reviewer'), { model: 'parent', effort: 'medium' });
  assert.deepEqual(selectWorker({ ...parent, effort: 'low' }, 'reader'),
    { model: 'parent', effort: 'low' });
  assert.equal(selectWorker({ ...parent, profile: '/another' }, 'reader').model, 'parent');
  assert.equal(selectWorker({ ...parent, model: 'other' }, 'reader').model, 'other');
  assert.equal(selectWorker(parent, 'builder').model, 'parent');
  chmodSync(path, 0o644);
  assert.throws(() => selectWorker(parent, 'reader'), /permissions/);
});

test('applies a Reader whose profile names the session profile through a symlink', (t) => {
  const { parent, path, preferences } = setup(t);
  const lab = dirname(parent.profile);
  const linked = join(lab, 'linked-codex');
  const linkedOther = join(lab, 'linked-other');

  symlinkSync(parent.profile, linked);
  mkdirSync(join(lab, 'other-codex'));
  symlinkSync(join(lab, 'other-codex'), linkedOther);
  writeRecord(path, { ...preferences, profile: linked });
  assert.deepEqual(selectWorker(parent, 'reader'), { model: 'reader-model', effort: 'high' });
  writeRecord(path, { ...preferences, profile: linkedOther });
  assert.equal(selectWorker(parent, 'reader').model, 'parent');
  writeRecord(path, { ...preferences, profile: join(lab, 'missing') });
  assert.equal(selectWorker(parent, 'reader').model, 'parent');
});

test('does not delegate a local action or accept an unknown effort', (t) => {
  const { parent, env, path, preferences } = setup(t);

  assert.deepEqual(selectWorker(parent, 'mcp-operator'), { model: 'parent', effort: 'none' });
  const roles = Object.fromEntries([['mcp-operator', { model: 'other', effort: 'low' }]]);

  writeRecord(path, { ...preferences, roles });
  assert.throws(() => rolePreferences(env), /role/);
  writeRecord(path, preferences);
  assert.deepEqual(selectWorker(parent, 'runner'), { model: 'parent', effort: 'low' });
  assert.deepEqual(selectWorker(parent, 'web-researcher'), { model: 'parent', effort: 'high' });
  assert.throws(() => selectWorker({ ...parent, effort: 'unknown' }, 'reader'));
  writeRecord(path, { ...preferences, roles: { reader: { model: 'other', effort: 'ultra' } } });
  assert.throws(() => rolePreferences(env), /role/);
});

test('rejects a non-boolean defaults switch', (t) => {
  const { env, path, preferences } = setup(t);

  writeRecord(path, { ...preferences, defaults: 'false' });
  assert.throws(() => rolePreferences(env), /format/);
});

test('uses the shipped model when a personal entry does not apply', (t) => {
  const { parent, path, preferences } = setup(t);
  const astra = { ...parent, model: 'gpt-6.3-astra' };

  writeRecord(path, preferences);
  assert.equal(selectWorker(astra, 'reader').model, 'gpt-6-luna');
  writeRecord(path, { ...preferences, parent: astra.model });
  assert.equal(selectWorker({ ...astra, profile: '/another' }, 'reader').model, 'gpt-6-luna');
  assert.equal(selectWorker({ ...astra, effort: 'low' }, 'reader').model, 'gpt-6-luna');
});

test('names the unreadable owner of the role settings where the platform has no user id', (t) => {
  const { env, path, preferences } = setup(t);

  writeRecord(path, preferences);
  t.mock.property(process, 'getuid', undefined);

  assert.throws(() => rolePreferences(env),
    /owner of .*codex-roles\.json cannot be read on this platform\. Remove the file/);
});

function plan(planType: string) {
  return { type: 'chatgpt', planType };
}

function check(account: unknown, provider = 'openai') {
  return () => {
    verifyAccount(provider, account);
  };
}

test('a worker model change needs the original provider and a ChatGPT account', () => {
  assert.doesNotThrow(check(plan('pro')));
  assert.throws(check(plan('plus'), 'other'));
  assert.throws(check({ type: 'apiKey' }));
  assert.throws(check(undefined));
});

test('only a recognized subscription can authorize a different worker model', () => {
  assert.doesNotThrow(check(plan('prolite')));
  assert.doesNotThrow(check(plan('plus')));
  assert.throws(check(plan('new-plan')));
  assert.throws(check(plan('free')));
  assert.throws(check(plan('enterprise_cbp_usage_based')));
});

const END: unknown = JSON.parse('null');

function catalog(page: Readonly<Record<string, unknown>>) {
  return verifySelection({ call: () => Promise.resolve(page), close: () => undefined,
    stopped: Promise.resolve() }, 'openai', { model: 'chosen', effort: 'high' });
}

test('reports an unavailable pair only after the catalog ends', async () => {
  const entry = { model: 'chosen', supportedReasoningEfforts: [{ reasoningEffort: 'low' }] };

  assert.equal(await catalog({ data: [entry], nextCursor: END }), 'unavailable');
  assert.equal(await catalog({ data: [], nextCursor: END }), 'unavailable');
});

test('rejects unreadable entries and broken pagination as catalog errors', async () => {
  await assert.rejects(catalog({ data: [{}], nextCursor: END }), /Malformed/);
  await assert.rejects(catalog({ data: [], nextCursor: false }), /pagination/);
  await assert.rejects(catalog({ data: [], nextCursor: 'repeat' }), /pagination/);
});

test('refuses to infer exhaustion from a truncated model list', async () => {
  await assert.rejects(catalog({ data: [] }), /pagination/);
});
