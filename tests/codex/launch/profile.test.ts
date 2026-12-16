import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  availableModel, matchesProvider,
} from '../../../hooks/codex/orchestra/worker/matches-provider.ts';

const DEFAULT: unknown = JSON.parse('null');
const CATALOG = {
  data: [{ id: 'chosen', model: 'chosen', supportedReasoningEfforts: [
    { reasoningEffort: 'medium' },
  ] }],
} as const;

test('recognizes the documented default only for an observed OpenAI parent', () => {
  assert.equal(matchesProvider(DEFAULT, 'openai'), true);
  assert.equal(matchesProvider(DEFAULT, 'work'), false);
  assert.equal(matchesProvider(undefined, 'openai'), false);
  assert.equal(matchesProvider('work', 'work'), true);
  assert.equal(matchesProvider('other', 'work'), false);
  assert.equal(matchesProvider('', ''), false);
});

test('refuses unavailable models and never rounds effort to a supported tier', () => {
  assert.equal(availableModel(CATALOG, 'chosen', 'medium'), true);
  assert.equal(availableModel(CATALOG, 'other', 'medium'), false);
  assert.equal(availableModel(CATALOG, 'chosen', 'high'), false);
  assert.equal(availableModel({}, 'chosen', 'medium'), false);
});
