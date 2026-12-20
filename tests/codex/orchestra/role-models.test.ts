import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { isRole, roles } from '../../../hooks/codex/orchestra/roles/roles.ts';
import { selectWorker } from '../../../hooks/codex/orchestra/roles/select-worker.ts';
import { writeRecord } from '../../../hooks/shared/files/write-record.ts';
import { codexStateRoot } from '../../../hooks/shared/store/layout/machine-store.ts';
import { makeLab } from '../fixtures/make-lab.ts';

function setup(t: TestContext, model = 'gpt-6.3-astra') {
  const { env, codex } = makeLab(t);
  const parent = { model, effort: 'max', profile: codex, env };
  const path = join(codexStateRoot(env), 'global', 'orchestra', 'codex-roles.json');
  const preferences = { format: 1, profile: codex, parent: model };

  return { parent, preferences, path };
}

function selections(parent: ReturnType<typeof setup>['parent']) {
  return Object.keys(roles).filter(isRole).sort().map((role) =>
    [role, selectWorker(parent, role)]);
}

test('selects the shipped workers and inherited roles for Astra', (t) => {
  const { parent } = setup(t);

  assert.deepEqual(selections(parent), [
    ['bug-hunter', { model: 'gpt-6.3-astra', effort: 'high' }],
    ['builder', { model: 'gpt-6.2-sol', effort: 'high', source: 'default' }],
    ['diff-reviewer', { model: 'gpt-6.3-astra', effort: 'medium' }],
    ['finisher', { model: 'gpt-6.3-astra', effort: 'high' }],
    ['mcp-operator', { model: 'gpt-6.3-astra', effort: 'none' }],
    ['plan-reviewer', { model: 'gpt-6.3-astra', effort: 'high' }],
    ['plan-writer', { model: 'gpt-6.3-astra', effort: 'high' }],
    ['reader', { model: 'gpt-6-luna', effort: 'high', source: 'default' }],
    ['research-writer', { model: 'gpt-6.3-astra', effort: 'high' }],
    ['runner', { model: 'gpt-6-luna', effort: 'low', source: 'default' }],
    ['web-researcher', { model: 'gpt-6-luna', effort: 'high', source: 'default' }],
  ]);
});

test('inherits another session model at each role ceiling', (t) => {
  const { parent } = setup(t, 'other');

  assert.deepEqual(selections(parent), [
    ['bug-hunter', { model: 'other', effort: 'high' }],
    ['builder', { model: 'other', effort: 'high' }],
    ['diff-reviewer', { model: 'other', effort: 'medium' }],
    ['finisher', { model: 'other', effort: 'high' }],
    ['mcp-operator', { model: 'other', effort: 'none' }],
    ['plan-reviewer', { model: 'other', effort: 'high' }],
    ['plan-writer', { model: 'other', effort: 'high' }],
    ['reader', { model: 'other', effort: 'high' }],
    ['research-writer', { model: 'other', effort: 'high' }],
    ['runner', { model: 'other', effort: 'low' }],
    ['web-researcher', { model: 'other', effort: 'high' }],
  ]);
});

test('a personal model wins and naming the parent restores one role', (t) => {
  const { parent, preferences, path } = setup(t);

  writeRecord(path, { ...preferences, roles: {
    reader: { model: 'gpt-6.3-astra', effort: 'medium' },
    runner: { model: 'gpt-6-luna', effort: 'low' },
  } });
  assert.deepEqual(selectWorker(parent, 'reader'), { model: 'gpt-6.3-astra', effort: 'medium' });
  assert.deepEqual(selectWorker(parent, 'runner'), { model: 'gpt-6-luna', effort: 'low' });
  assert.equal(selectWorker(parent, 'builder').model, 'gpt-6.2-sol');
});

test('turning defaults off preserves personal entries and the inherited effort cap', (t) => {
  const { parent, preferences, path } = setup(t);
  const settings = { ...preferences, roles: { builder: { model: 'mine', effort: 'medium' } } };

  writeRecord(path, settings);
  assert.equal(selectWorker(parent, 'runner').model, 'gpt-6-luna');
  writeRecord(path, { ...settings, defaults: false });
  assert.deepEqual(selectWorker(parent, 'runner'), { model: 'gpt-6.3-astra', effort: 'low' });
  assert.deepEqual(selectWorker(parent, 'builder'), { model: 'mine', effort: 'medium' });
});

test('caps a shipped choice at the session effort', (t) => {
  const { parent } = setup(t);

  assert.deepEqual(selectWorker({ ...parent, effort: 'low' }, 'reader'),
    { model: 'gpt-6-luna', effort: 'low', source: 'default' });
});
