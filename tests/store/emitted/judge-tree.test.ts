import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseLayout, type Layout } from '../../repository/store-layout/get-layout-violations.ts';
import { LAYOUT_DIRECTORY, readLayout } from '../../repository/store-layout/read-layout.ts';
import { FORM_PATTERNS, findReached, judgeTree } from './judge-tree.ts';

const CASE = 'claude/memento/remember';

const ROOTS = { project: '/p' };

const VOCABULARY = {
  forms: ['month', 'day-clock', 'uuid', 'safe-id', 'word', 'free'],
  breaches: ['key-in-name', 'top-name-shared', 'missing-level'],
  parts: ['plan-folders', 'session-logs'],
};

const PROJECT_ROOTS = [
  { id: 'project', base: 'project', segments: [] },
  { id: 'project-store', parent: 'project', segments: [[{ literal: '.yapus' }]] },
  {
    id: 'plan-folder',
    parent: 'project-store',
    segments: [
      [{ literal: 'plans' }],
      [{ key: 'month', form: 'month' }],
      [{ key: 'topic', form: 'word' }],
    ],
  },
];

// .yapus/memory/<kind>/<title>.md
const NOTES = {
  id: 'memory-notes',
  root: 'project-store',
  keys: ['kind'],
  levels: [[{ literal: 'memory' }], [{ key: 'kind', form: 'word' }]],
  name: [{ identity: 'title', form: 'free' }, { literal: '.md' }],
  identity: ['title'],
  writer: 'code',
};

// .yapus/plans/<month>/<topic>/plan.md
const PLAN = {
  id: 'plan',
  root: 'plan-folder',
  keys: [],
  levels: [],
  name: [{ literal: 'plan.md' }],
  identity: [],
  writer: 'code',
};

// .yapus/plans/<month>/<topic>/<slice>.md, without its exemption
const SLICE_NOTES = {
  id: 'slice-notes',
  root: 'plan-folder',
  keys: ['slice'],
  levels: [],
  name: [{ key: 'slice', form: 'word' }, { literal: '.md' }],
  identity: [],
  writer: 'agent',
};

const EXEMPT_SLICE_NOTES = {
  ...SLICE_NOTES,
  exemptUntil: 'plan-folders',
  breaches: [{ kind: 'key-in-name', key: 'slice' }],
};

// .yapus/sessions/<month>/<time>_<session>.jsonl
const LOGS = {
  id: 'session-logs-claude',
  root: 'project-store',
  keys: ['month'],
  levels: [[{ literal: 'sessions' }], [{ key: 'month', form: 'month' }]],
  name: [
    { identity: 'time', form: 'day-clock' },
    { literal: '_' },
    { identity: 'session', form: 'safe-id' },
    { literal: '.jsonl' },
  ],
  identity: ['time', 'session'],
  writer: 'code',
  exemptUntil: 'session-logs',
  breaches: [{ kind: 'missing-level', key: 'harness' }],
};

// .yapus/sessions/<month>/<time>_codex-<thread>.jsonl
const CODEX_LOGS = {
  ...LOGS,
  id: 'session-logs-codex',
  keys: ['month', 'harness'],
  name: [
    { identity: 'time', form: 'day-clock' },
    { literal: '_' },
    { key: 'harness', value: 'codex' },
    { literal: '-' },
    { identity: 'thread', form: 'safe-id' },
    { literal: '.jsonl' },
  ],
  identity: ['time', 'thread'],
  breaches: [{ kind: 'key-in-name', key: 'harness' }, { kind: 'missing-level', key: 'harness' }],
};

// <path>.<uuid> at any depth of the project store
const TEMPORARIES = {
  id: 'record-temporaries',
  root: 'project-store',
  keys: [],
  levels: 'any',
  name: [{ identity: 'file', form: 'free' }, { literal: '.' }, { identity: 'id', form: 'uuid' }],
  identity: ['file', 'id'],
  writer: 'code',
  transient: true,
};

// .yapus/prompts/<session>.jsonl, the old logs
const OLD_LOGS = {
  collection: 'session-logs-claude',
  root: 'project-store',
  levels: [[{ literal: 'prompts' }]],
  name: [{ identity: 'session', form: 'safe-id' }, { literal: '.jsonl' }],
  writers: ['claude/memento/upgrade'],
};

const UUID = '0b6e2b4c-6a52-4f39-9d2e-7d0f3c1a9b88';

function makeLayout(
  collections: readonly unknown[],
  legacy: readonly unknown[] = [],
  vocabulary: unknown = VOCABULARY,
): Layout {
  return parseLayout({
    vocabulary,
    places: {
      machine: { roots: [], collections: [] },
      project: { roots: PROJECT_ROOTS, collections },
      planFolder: { roots: [], collections: [] },
    },
    legacy,
  }).layout;
}

test('passes a path that a collection declares', () => {
  const layout = makeLayout([NOTES, PLAN]);
  const entries = ['/p/.yapus/memory/work/scan-built.md', '/p/.yapus/plans/2026-12/scan/plan.md'];

  assert.deepEqual(judgeTree(layout, { roots: ROOTS, entries }, CASE), []);
});

test('passes a directory above a declared shape', () => {
  const layout = makeLayout([NOTES, PLAN]);
  const entries = [
    '/p/.yapus',
    '/p/.yapus/memory',
    '/p/.yapus/memory/work',
    '/p/.yapus/plans/2026-12/scan',
  ];

  assert.deepEqual(judgeTree(layout, { roots: ROOTS, entries }, CASE), []);
});

test('names a path that no shape declares', () => {
  const layout = makeLayout([NOTES]);
  const entries = ['/p/.yapus/memory/work/notes', '/p/.yapus/memory/work/notes/scan.md'];

  assert.deepEqual(judgeTree(layout, { roots: ROOTS, entries }, CASE), [
    `emitted: ${ CASE }: /p/.yapus/memory/work/notes matches no declared shape`,
    `emitted: ${ CASE }: /p/.yapus/memory/work/notes/scan.md matches no declared shape`,
  ]);
});

test('judges no path outside every declared root', () => {
  const layout = makeLayout([NOTES]);
  const entries = ['/q/.yapus/memory/notes.txt'];

  assert.deepEqual(judgeTree(layout, { roots: ROOTS, entries }, CASE), []);
});

test('reads an underscore in a topic as the end of its word', () => {
  const layout = makeLayout([PLAN]);
  const entries = ['/p/.yapus/plans/2026-12/codex_review/plan.md'];

  assert.deepEqual(judgeTree(layout, { roots: ROOTS, entries }, CASE), [
    `emitted: ${ CASE }: /p/.yapus/plans/2026-12/codex_review/plan.md matches no declared shape`,
  ]);
});

test('names a declared key in a name of a collection without exemptUntil', () => {
  const layout = makeLayout([SLICE_NOTES]);
  const entries = ['/p/.yapus/plans/2026-12/scan/s1.md'];

  assert.deepEqual(judgeTree(layout, { roots: ROOTS, entries }, CASE), [
    `emitted: ${ CASE }: /p/.yapus/plans/2026-12/scan/s1.md holds the declared key slice in its name`,
  ]);
});

test('passes a declared key in a name of an exempt collection', () => {
  const layout = makeLayout([EXEMPT_SLICE_NOTES]);
  const entries = ['/p/.yapus/plans/2026-12/scan/s1.md'];

  assert.deepEqual(judgeTree(layout, { roots: ROOTS, entries }, CASE), []);
});

test('passes the fixed value of a key in an exempt collection', () => {
  const layout = makeLayout([CODEX_LOGS]);
  const entries = ['/p/.yapus/sessions/2026-12/19T09-33-59Z_codex-t1.jsonl'];

  assert.deepEqual(judgeTree(layout, { roots: ROOTS, entries }, CASE), []);
});

test('names another value at a key with a fixed value', () => {
  const layout = makeLayout([CODEX_LOGS]);
  const entries = ['/p/.yapus/sessions/2026-12/19T09-33-59Z_claude-t1.jsonl'];

  assert.deepEqual(judgeTree(layout, { roots: ROOTS, entries }, CASE), [
    `emitted: ${ CASE }: /p/.yapus/sessions/2026-12/19T09-33-59Z_claude-t1.jsonl matches no `
    + 'declared shape',
  ]);
});

test('names a legacy shape of an exempt collection from an operation it does not name', () => {
  const layout = makeLayout([LOGS], [OLD_LOGS]);
  const entries = ['/p/.yapus/prompts', '/p/.yapus/prompts/s1.jsonl'];

  assert.deepEqual(judgeTree(layout, { roots: ROOTS, entries }, CASE), [
    `emitted: ${ CASE }: /p/.yapus/prompts matches a legacy shape of session-logs-claude whose `
    + `writers do not name ${ CASE }`,
    `emitted: ${ CASE }: /p/.yapus/prompts/s1.jsonl matches a legacy shape of `
    + `session-logs-claude whose writers do not name ${ CASE }`,
  ]);
});

test('passes a legacy shape from an operation it names', () => {
  const layout = makeLayout([LOGS], [OLD_LOGS]);
  const entries = ['/p/.yapus/prompts', '/p/.yapus/prompts/s1.jsonl'];

  assert.deepEqual(judgeTree(layout, { roots: ROOTS, entries }, 'claude/memento/upgrade'), []);
});

test('names a transient entry left behind', () => {
  const layout = makeLayout([NOTES, TEMPORARIES]);
  const entries = ['/p/.yapus/memory/work', `/p/.yapus/memory/work/scan.md.${ UUID }`];

  assert.deepEqual(judgeTree(layout, { roots: ROOTS, entries }, CASE), [
    `emitted: ${ CASE }: /p/.yapus/memory/work/scan.md.${ UUID } is transient and was left behind`,
  ]);
});

test('finds the collections reached, leaving out transient ones', () => {
  const layout = makeLayout([NOTES, PLAN, TEMPORARIES]);
  const entries = [
    '/p/.yapus/memory/work',
    '/p/.yapus/memory/work/scan.md',
    `/p/.yapus/memory/work/scan.md.${ UUID }`,
    '/p/.yapus/plans/2026-12/scan',
  ];

  assert.deepEqual(findReached(layout, { roots: ROOTS, entries }), ['memory-notes']);
});

test('holds one pattern for each form of the vocabulary', () => {
  const { forms } = parseLayout(readLayout(LAYOUT_DIRECTORY)).layout.vocabulary;

  assert.deepEqual([...FORM_PATTERNS.keys()].sort(), [...forms].sort());
});

test('fails on a form that has no pattern', () => {
  const layout = makeLayout([{ ...NOTES, name: [{ identity: 'title', form: 'color' }] }], [], {
    ...VOCABULARY,
    forms: [...VOCABULARY.forms, 'color'],
  });

  assert.throws(() => judgeTree(layout, { roots: ROOTS, entries: [] }, CASE), {
    message: 'emitted: the form color has no pattern; add it to FORM_PATTERNS',
  });
});
