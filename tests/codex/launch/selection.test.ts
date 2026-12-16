import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import {
  rolePreferences, selectWorker, verifyAccount,
} from '../../../hooks/codex/orchestra/roles/select-worker.ts';
import { settingsRoot } from '../../../hooks/shared/history/machine-root.ts';
import { writeRecord } from '../../../hooks/shared/files/write-record.ts';
import { makeLab } from '../fixtures/make-lab.ts';

function setup(t: TestContext) {
  const lab = makeLab(t);
  const home = join(lab.root, 'home');
  const parent = { model: 'parent', effort: 'persistent', profile: lab.codex, env: lab.env };
  const path = join(settingsRoot(home), 'codex-roles.json');
  const preferences = {
    format: 1, profile: lab.codex, parent: 'parent',
    roles: { reader: { model: 'reader-model', effort: 'high' } },
  };

  return { parent, home, path, preferences };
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
});

test('does not delegate a local action or accept an unknown effort', (t) => {
  const { parent, home, path, preferences } = setup(t);

  assert.throws(() => selectWorker(parent, 'mcp-operator'));
  assert.throws(() => selectWorker(parent, 'runner'));
  assert.throws(() => selectWorker(parent, 'web-researcher'));
  assert.throws(() => selectWorker({ ...parent, effort: 'unknown' }, 'reader'));
  writeRecord(path, { ...preferences, roles: { reader: { model: 'other', effort: 'ultra' } } });
  assert.throws(() => rolePreferences(home), /role/);
});

test('a model change cannot flow through another provider, API key or missing account', () => {
  assert.doesNotThrow(() => {
    verifyAccount('openai', { type: 'chatgpt', planType: 'pro' });
  });
  assert.throws(() => {
    verifyAccount('other', { type: 'chatgpt', planType: 'plus' });
  });
  assert.throws(() => {
    verifyAccount('openai', { type: 'apiKey' });
  });
  assert.throws(() => {
    verifyAccount('openai', undefined);
  });
});

test('only a recognized subscription can authorize a different worker model', () => {
  const check = (planType: string) => {
    verifyAccount('openai', { type: 'chatgpt', planType });
  };

  assert.doesNotThrow(() => {
    check('prolite');
  });
  assert.doesNotThrow(() => {
    check('plus');
  });
  assert.throws(() => {
    check('new-plan');
  }, /subscription/);
  assert.throws(() => {
    check('free');
  }, /subscription/);
  assert.throws(() => {
    check('enterprise_cbp_usage_based');
  }, /subscription/);
});
