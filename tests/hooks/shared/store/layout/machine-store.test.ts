import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  decisionsDirectory,
  marketDirectory,
  ordoDirectory,
  personRulesDirectory,
  projectDirectory,
  runtimeRoot,
  stateRoot,
} from '../../../../../hooks/shared/store/layout/machine-store.ts';

const KEYS = { harness: 'claude', profile: 'default', origin: 'yapus' } as const;

test('keeps what a person owns under user-data', () => {
  assert.equal(decisionsDirectory('/h'), '/h/.yapus/user-data/decisions');
  assert.equal(personRulesDirectory('/h'), '/h/.yapus/user-data/rules');
  assert.equal(projectDirectory('/h', 'p1'), '/h/.yapus/user-data/projects/p1');
});

test('lays state and runtime out by harness, profile and origin', () => {
  assert.equal(stateRoot('/h', KEYS), '/h/.yapus/user-data/state/claude/default/yapus');
  assert.equal(runtimeRoot('/h', KEYS), '/h/.yapus/runtime/claude/default/yapus');
});

test('keeps the market and ordo beside user-data', () => {
  assert.equal(marketDirectory('/h'), '/h/.yapus/marketplaces/codex');
  assert.equal(ordoDirectory('/h'), '/h/.yapus/ordo');
});

test('refuses a home that is not absolute', () => {
  assert.throws(() => decisionsDirectory('h'), /absolute home/u);
});
