import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { findRootSpellings } from './find-root-spellings.ts';
import { getLayoutViolations, parseLayout } from './get-layout-violations.ts';
import { LAYOUT_DIRECTORY, type PlaceName, readLayout } from './read-layout.ts';

const ROOT = join(import.meta.dirname, '..', '..', '..');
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

test('declares each collection of the machine store and the harness folders', () => {
  assert.deepEqual(getIds('machine'), [
    'claude-decisions',
    'claude-decisions-ignore',
    'codex-decisions',
    'claude-person-rules',
    'codex-person-rules',
    'claude-settings',
    'claude-session-settings',
    'codex-settings',
    'codex-roles',
    'work-records',
    'slice-receipts',
    'codex-runs',
    'runtime-stamps',
    'prompt-proofs',
    'agreement-proofs',
    'dive-stores',
    'market',
    'market-previous',
    'layout-backups',
    'ordo-backups',
    'pointer',
    'portable-ordo',
    'claude-ordo',
    'claude-rules',
    'plugin-data',
    'afk-prompts',
    'auto-memory',
    'installed-plugins',
    'claude-transcripts',
    'codex-sessions',
    'plugin-caches',
    'record-temporaries',
    'locks',
    'hooks-staging',
    'market-next',
    'worker-folders',
  ]);
});

test('marks the machine store collections that a writer removes when it ends', () => {
  assert.deepEqual(
    layout.collections
      .filter((collection) => collection.place === 'machine' && collection.isTransient)
      .map(({ id }) => id),
    ['record-temporaries', 'locks', 'hooks-staging', 'market-next', 'worker-folders'],
  );
});

test('exempts the machine store collections whose written shape breaks the rule', () => {
  const missing = (...keys: string[]): object[] =>
    keys.map((key) => ({ kind: 'missing-level', key }));
  const keyInName = (key: string): object => ({ kind: 'key-in-name', key });
  const until = (id: string, breaches: object[]): object =>
    ({ id, exemptUntil: 'machine-store', breaches });

  assert.deepEqual(getExemptions('machine'), [
    until('claude-person-rules', [{ kind: 'top-name-shared', key: undefined }]),
    until('codex-person-rules', [{ kind: 'top-name-shared', key: undefined }]),
    until('claude-settings', missing('harness', 'profile', 'plugin')),
    until('claude-session-settings', [
      keyInName('session'), ...missing('harness', 'profile', 'plugin'),
    ]),
    until('codex-settings', missing('harness', 'profile', 'plugin')),
    until('codex-roles', [keyInName('harness'), ...missing('profile')]),
    until('codex-runs', missing('harness')),
    until('runtime-stamps', missing('profile', 'origin')),
    until('prompt-proofs', missing('profile', 'origin')),
    until('agreement-proofs', missing('profile', 'origin')),
    until('dive-stores', [keyInName('kind'), ...missing('profile', 'origin')]),
    until('market', missing('harness')),
    until('market-previous', [keyInName('kind'), ...missing('harness')]),
    until('layout-backups', missing('project')),
    until('ordo-backups', [keyInName('what')]),
    until('afk-prompts', [keyInName('session')]),
    until('market-next', [keyInName('kind')]),
    until('worker-folders', [keyInName('kind')]),
  ]);
});

test('declares the legacy shapes and the operations allowed to write them', () => {
  assert.deepEqual(
    layout.legacy.map(({ collection, root, writers }) => ({ collection, root, writers })),
    [
      { collection: 'session-logs-claude', root: 'project-store', writers: [] },
      { collection: 'plan', root: 'project-store', writers: [] },
      { collection: 'claude-decisions', root: 'home-store', writers: ['codex/package/state'] },
      { collection: 'claude-person-rules', root: 'home-store', writers: ['codex/package/state'] },
      { collection: 'claude-settings', root: 'home-store', writers: ['codex/package/state'] },
    ],
  );
});

// CI gives the base: a pull request's base commit, or a push's previous commit.
test('spells the store and harness root names only where the allowlist holds them', () => {
  assert.deepEqual(findRootSpellings(ROOT, process.env.YAPUS_VERSIONS_BASE), []);
});
