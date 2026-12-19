import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { makeTempDir } from '../../helpers/make-temp-dir.ts';
import { getLayoutViolations } from './get-layout-violations.ts';
import { type LayoutFiles, readLayout } from './read-layout.ts';

const D2 = "is not allowed here; write the form of the plan's D2";

const VOCABULARY = {
  forms: ['day-clock', 'free', 'safe-id', 'word'],
  breaches: ['key-in-name', 'top-name-shared', 'missing-level'],
  parts: ['afk-runs', 'machine-store', 'session-logs'],
};

const EMPTY_PLACE = { roots: [], collections: [] };

const PROJECT_ROOTS = [
  { id: 'project', base: 'project', segments: [] },
  { id: 'project-store', parent: 'project', segments: [[{ literal: '.yapus' }]] },
];

const MACHINE_ROOTS = [
  { id: 'claude-machine', base: 'claude-config', segments: [[{ literal: '.yapus' }]] },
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

// .yapus/sessions/<time>_<session>.jsonl
const LOGS = {
  id: 'session-logs',
  root: 'project-store',
  keys: [],
  levels: [[{ literal: 'sessions' }]],
  name: [
    { identity: 'time', form: 'day-clock' },
    { literal: '_' },
    { identity: 'session', form: 'safe-id' },
    { literal: '.jsonl' },
  ],
  identity: ['time', 'session'],
  writer: 'code',
};

// .yapus/sessions/<time>_codex-<thread>.jsonl
const CODEX_LOGS = {
  ...LOGS,
  id: 'codex-logs',
  keys: ['harness'],
  name: [
    { identity: 'time', form: 'day-clock' },
    { literal: '_' },
    { key: 'harness', value: 'codex' },
    { literal: '-' },
    { identity: 'thread', form: 'safe-id' },
    { literal: '.jsonl' },
  ],
  identity: ['time', 'thread'],
};

// .yapus/afk/<time>_<session>/
const RUNS = {
  id: 'afk-runs',
  root: 'project-store',
  keys: ['session'],
  levels: [[{ literal: 'afk' }]],
  name: [
    { identity: 'time', form: 'day-clock' },
    { literal: '_' },
    { key: 'session', form: 'safe-id' },
  ],
  identity: ['time'],
  writer: 'code',
  below: 'any',
};

// <config>/.yapus/memory/rules/<title>.md
const PERSON_RULES = {
  id: 'person-rules',
  root: 'claude-machine',
  keys: [],
  levels: [[{ literal: 'memory' }], [{ literal: 'rules' }]],
  name: [{ identity: 'title', form: 'free' }, { literal: '.md' }],
  identity: ['title'],
  writer: 'code',
};

const SHARED_TOP_NAME = {
  breaches: [{ kind: 'top-name-shared' }],
  exemptUntil: 'machine-store',
};

const MISSING_HARNESS = {
  breaches: [{ kind: 'missing-level', key: 'harness' }],
  exemptUntil: 'session-logs',
};

function makeFiles(
  collections: readonly unknown[],
  files: Partial<LayoutFiles> = {},
): LayoutFiles {
  return {
    vocabulary: VOCABULARY,
    places: {
      machine: EMPTY_PLACE,
      project: { roots: PROJECT_ROOTS, collections },
      planFolder: EMPTY_PLACE,
    },
    legacy: [],
    ...files,
  };
}

function makeMachineFiles(collection: unknown): LayoutFiles {
  return makeFiles([NOTES], {
    places: {
      machine: { roots: MACHINE_ROOTS, collections: [collection] },
      project: { roots: PROJECT_ROOTS, collections: [NOTES] },
      planFolder: EMPTY_PLACE,
    },
  });
}

test('finds nothing in declarations of the D2 form', () => {
  assert.deepEqual(getLayoutViolations(makeFiles([NOTES, LOGS])), []);
});

test('names a field of a collection outside the D2 form', () => {
  assert.deepEqual(getLayoutViolations(makeFiles([{ ...NOTES, legacy: [] }])), [
    `store-layout: project.json: collections[0].legacy: [] ${ D2 }`,
  ]);
});

test('names a legacy field in a place file', () => {
  const files = makeFiles([], {
    places: {
      machine: EMPTY_PLACE,
      project: { roots: PROJECT_ROOTS, collections: [], legacy: [] },
      planFolder: EMPTY_PLACE,
    },
  });

  assert.deepEqual(getLayoutViolations(files), [`store-layout: project.json: legacy: [] ${ D2 }`]);
});

test('names a form the vocabulary does not hold', () => {
  const levels = [[{ literal: 'memory' }], [{ key: 'kind', form: 'colour' }]];

  assert.deepEqual(getLayoutViolations(makeFiles([{ ...NOTES, levels }])), [
    `store-layout: project.json: collections[0].levels[1][0].form: "colour" ${ D2 }`,
  ]);
});

test('names a breach kind the vocabulary does not hold', () => {
  const breaches = [{ kind: 'too-deep' }];

  assert.deepEqual(
    getLayoutViolations(makeFiles([{ ...NOTES, breaches, exemptUntil: 'session-logs' }])),
    [
      `store-layout: project.json: collections[0].breaches[0].kind: "too-deep" ${ D2 }`,
      'store-layout: memory-notes: breaches and exemptUntil come together; set both or neither',
    ],
  );
});

test('keeps a collection whose breach is outside the format', () => {
  const breaches = [{ kind: 'missing-level' }];
  const legacy = [{
    collection: 'session-logs',
    root: 'project-store',
    levels: [[{ literal: 'prompts' }]],
    name: [{ identity: 'session', form: 'safe-id' }, { literal: '.jsonl' }],
    writers: [],
  }];
  const collections = [{ ...LOGS, breaches, exemptUntil: 'session-logs' }];

  assert.deepEqual(getLayoutViolations(makeFiles(collections, { legacy })), [
    `store-layout: project.json: collections[0].breaches[0].key: nothing ${ D2 }`,
    'store-layout: session-logs: breaches and exemptUntil come together; set both or neither',
  ]);
});

test('names a part the vocabulary does not hold', () => {
  assert.deepEqual(
    getLayoutViolations(makeFiles([{ ...LOGS, ...MISSING_HARNESS, exemptUntil: 'someday' }])),
    [
      `store-layout: project.json: collections[0].exemptUntil: "someday" ${ D2 }`,
      'store-layout: session-logs: breaches and exemptUntil come together; set both or neither',
    ],
  );
});

test('names a key piece whose key the collection does not list', () => {
  assert.deepEqual(getLayoutViolations(makeFiles([{ ...NOTES, keys: [] }])), [
    `store-layout: project.json: collections[0].levels[1][0].key: "kind" ${ D2 }`,
  ]);
});

test('names a listed key that no piece uses', () => {
  assert.deepEqual(getLayoutViolations(makeFiles([{ ...NOTES, keys: ['kind', 'month'] }])), [
    `store-layout: project.json: collections[0].keys[1]: "month" ${ D2 }`,
  ]);
});

test('names a root that no place file declares', () => {
  assert.deepEqual(getLayoutViolations(makeFiles([{ ...NOTES, root: 'nowhere' }])), [
    `store-layout: project.json: collections[0].root: "nowhere" ${ D2 }`,
  ]);
});

test('names vocabulary breach kinds that differ from the judged ones', () => {
  const vocabulary = { ...VOCABULARY, breaches: ['key-in-name', 'missing-level'] };

  assert.deepEqual(getLayoutViolations(makeFiles([NOTES], { vocabulary })), [
    `store-layout: vocabulary.json: breaches: ["key-in-name","missing-level"] ${ D2 }`,
  ]);
});

test('names a key in a name that no breach lists', () => {
  assert.deepEqual(getLayoutViolations(makeFiles([RUNS])), [
    'store-layout: afk-runs: the key session sits in a name and no key-in-name breach lists it; '
    + 'make it a level, or list the breach with exemptUntil',
  ]);
});

test('passes a key in a name that an exempt breach lists', () => {
  const breaches = [{ kind: 'key-in-name', key: 'session' }];

  assert.deepEqual(
    getLayoutViolations(makeFiles([{ ...RUNS, breaches, exemptUntil: 'afk-runs' }])),
    [],
  );
});

test('names a key with a fixed value in a name that no breach lists', () => {
  assert.deepEqual(getLayoutViolations(makeFiles([CODEX_LOGS])), [
    'store-layout: codex-logs: the key harness sits in a name and no key-in-name breach lists it; '
    + 'make it a level, or list the breach with exemptUntil',
  ]);
});

test('passes a key with a fixed value in a name that an exempt breach lists', () => {
  const breaches = [{ kind: 'key-in-name', key: 'harness' }];

  assert.deepEqual(
    getLayoutViolations(makeFiles([{ ...CODEX_LOGS, breaches, exemptUntil: 'session-logs' }])),
    [],
  );
});

test('names a key beside other pieces in a level that no breach lists', () => {
  const levels = [
    [{ literal: 'afk' }],
    [{ literal: 'run-' }, { key: 'session', form: 'safe-id' }],
  ];
  const name = [{ identity: 'file', form: 'free' }];
  const runFiles = { ...RUNS, levels, name, identity: ['file'] };

  assert.deepEqual(getLayoutViolations(makeFiles([runFiles])), [
    'store-layout: afk-runs: the key session sits in a name and no key-in-name breach lists it; '
    + 'make it a level, or list the breach with exemptUntil',
  ]);
});

test('names a key-in-name breach whose key is a level of its own', () => {
  const stale = { breaches: [{ kind: 'key-in-name', key: 'kind' }], exemptUntil: 'session-logs' };

  assert.deepEqual(getLayoutViolations(makeFiles([{ ...NOTES, ...stale }])), [
    'store-layout: memory-notes: the breach key-in-name kind no longer holds; remove it',
  ]);
});

test('names an identity piece that the identity list does not declare', () => {
  assert.deepEqual(getLayoutViolations(makeFiles([{ ...LOGS, identity: ['time'] }])), [
    'store-layout: session-logs: the identity session is not declared in its identity list',
  ]);
});

test('names a declared identity that the name does not hold', () => {
  assert.deepEqual(getLayoutViolations(makeFiles([{ ...NOTES, identity: ['title', 'time'] }])), [
    'store-layout: memory-notes: the identity time is declared but absent from the name',
  ]);
});

test('names a machine store top name that the project store also holds', () => {
  assert.deepEqual(getLayoutViolations(makeMachineFiles(PERSON_RULES)), [
    'store-layout: the machine store top name memory is also a project store top name; '
    + 'rename one, or list top-name-shared on person-rules',
  ]);
});

test('passes a shared top name that an exempt breach lists', () => {
  const shared = { ...PERSON_RULES, ...SHARED_TOP_NAME };

  assert.deepEqual(getLayoutViolations(makeMachineFiles(shared)), []);
});

test('names a top-name-shared breach on a top name the project store does not hold', () => {
  const levels = [[{ literal: 'decisions' }]];

  assert.deepEqual(
    getLayoutViolations(makeMachineFiles({ ...PERSON_RULES, levels, ...SHARED_TOP_NAME })),
    ['store-layout: person-rules: the breach top-name-shared no longer holds; remove it'],
  );
});

test('passes a missing-level breach whose key is no level', () => {
  assert.deepEqual(getLayoutViolations(makeFiles([{ ...LOGS, ...MISSING_HARNESS }])), []);
});

test('names a missing-level breach whose key is already a level', () => {
  const breaches = [{ kind: 'missing-level', key: 'kind' }];
  const stale = { ...NOTES, breaches, exemptUntil: 'session-logs' };

  assert.deepEqual(getLayoutViolations(makeFiles([stale])), [
    'store-layout: memory-notes: the breach missing-level kind no longer holds; remove it',
  ]);
});

test('names breaches listed without exemptUntil', () => {
  const breaches = [{ kind: 'missing-level', key: 'harness' }];

  assert.deepEqual(getLayoutViolations(makeFiles([{ ...LOGS, breaches }])), [
    'store-layout: session-logs: breaches and exemptUntil come together; set both or neither',
  ]);
});

test('names exemptUntil set without breaches', () => {
  assert.deepEqual(getLayoutViolations(makeFiles([{ ...LOGS, exemptUntil: 'session-logs' }])), [
    'store-layout: session-logs: breaches and exemptUntil come together; set both or neither',
  ]);
});

test('names a legacy shape of a collection that no place file declares', () => {
  const legacy = [{
    collection: 'prompt-logs',
    root: 'project-store',
    levels: [[{ literal: 'prompts' }]],
    name: [{ identity: 'session', form: 'safe-id' }, { literal: '.jsonl' }],
    writers: [],
  }];

  assert.deepEqual(getLayoutViolations(makeFiles([LOGS], { legacy })), [
    'store-layout: legacy.json: entry 1 names prompt-logs, which no place file declares',
  ]);
});

test('passes a legacy shape of a declared collection', () => {
  const legacy = [{
    collection: 'session-logs',
    root: 'project-store',
    levels: [[{ literal: 'prompts' }]],
    name: [{ identity: 'session', form: 'safe-id' }, { literal: '.jsonl' }],
    writers: [],
  }];

  assert.deepEqual(getLayoutViolations(makeFiles([LOGS], { legacy })), []);
});

test('reads an absent place file as a place with no roots and no collections', (t) => {
  const directory = makeTempDir(t);

  writeFileSync(join(directory, 'vocabulary.json'), JSON.stringify(VOCABULARY));
  writeFileSync(join(directory, 'project.json'), JSON.stringify({
    roots: PROJECT_ROOTS,
    collections: [NOTES],
  }));

  const files = readLayout(directory);

  assert.deepEqual(files.places.machine, EMPTY_PLACE);
  assert.deepEqual(getLayoutViolations(files), []);
});

test('names a place file that is not JSON', (t) => {
  const directory = makeTempDir(t);

  writeFileSync(join(directory, 'vocabulary.json'), JSON.stringify(VOCABULARY));
  writeFileSync(join(directory, 'project.json'), '{');

  assert.deepEqual(getLayoutViolations(readLayout(directory)), [
    `store-layout: project.json: (file): nothing ${ D2 }`,
  ]);
});
