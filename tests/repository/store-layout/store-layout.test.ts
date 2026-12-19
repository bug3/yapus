import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getLayoutViolations, parseLayout } from './get-layout-violations.ts';
import { LAYOUT_DIRECTORY, type PlaceName, readLayout } from './read-layout.ts';

const FILES = readLayout(LAYOUT_DIRECTORY);
const { layout } = parseLayout(FILES);

function getIds(place: PlaceName): string[] {
  return layout.collections.filter((collection) => collection.place === place).map(({ id }) => id);
}

function getExemptions(place: PlaceName): object[] {
  return layout.collections
    .filter((collection) => collection.place === place && collection.exemptUntil !== undefined)
    .map(({ id, exemptUntil, breaches }) => ({ id, exemptUntil, breaches }));
}

test('holds no breach of the layout rule in the declarations', () => {
  assert.deepEqual(getLayoutViolations(FILES), []);
});

test('declares each collection of the project store', () => {
  assert.deepEqual(getIds('project'), [
    'memory-notes',
    'memory-ignore',
    'memory-consolidation',
    'session-ignore',
    'session-logs-claude',
    'session-logs-codex',
    'afk-ignore',
    'afk-runs',
    'settings-local',
    'repository-ordo',
  ]);
});

test('declares each collection of a plan folder', () => {
  assert.deepEqual(getIds('planFolder'), [
    'plan',
    'agreement',
    'research',
    'slice-notes',
    'slice-diffs',
    'hunt-reviews',
    'sibling-plans',
    'topic-files',
  ]);
});

test('exempts the project store collections whose written shape breaks the rule', () => {
  assert.deepEqual(getExemptions('project'), [
    {
      id: 'session-logs-claude',
      exemptUntil: 'session-logs',
      breaches: [{ kind: 'missing-level', key: 'harness' }],
    },
    {
      id: 'session-logs-codex',
      exemptUntil: 'session-logs',
      breaches: [
        { kind: 'key-in-name', key: 'harness' },
        { kind: 'missing-level', key: 'harness' },
      ],
    },
    {
      id: 'afk-runs',
      exemptUntil: 'afk-runs',
      breaches: [
        { kind: 'key-in-name', key: 'session' },
        { kind: 'missing-level', key: 'harness' },
      ],
    },
  ]);
});

test('exempts the plan folder collections whose written shape breaks the rule', () => {
  assert.deepEqual(getExemptions('planFolder'), [
    {
      id: 'research',
      exemptUntil: 'plan-folders',
      breaches: [{ kind: 'key-in-name', key: 'kind' }],
    },
    {
      id: 'slice-notes',
      exemptUntil: 'plan-folders',
      breaches: [{ kind: 'key-in-name', key: 'slice' }],
    },
    {
      id: 'slice-diffs',
      exemptUntil: 'plan-folders',
      breaches: [{ kind: 'key-in-name', key: 'slice' }, { kind: 'key-in-name', key: 'kind' }],
    },
    {
      id: 'hunt-reviews',
      exemptUntil: 'plan-folders',
      breaches: [{ kind: 'key-in-name', key: 'kind' }, { kind: 'key-in-name', key: 'role' }],
    },
    {
      id: 'sibling-plans',
      exemptUntil: 'plan-folders',
      breaches: [{ kind: 'key-in-name', key: 'topic' }, { kind: 'key-in-name', key: 'part' }],
    },
  ]);
});
