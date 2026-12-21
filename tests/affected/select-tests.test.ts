import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { FileKind, Reach } from './reach/read-reach.ts';
import { selectTests } from './select-tests.ts';

const ALPHA = 'tests/demo/alpha.test.ts';
const BETA = 'tests/demo/beta.test.ts';
const GAMMA = 'tests/demo/gamma.test.ts';
const EVERY_TEST: readonly string[] = [ALPHA, BETA, GAMMA];
const TREE_TEXTS: readonly string[] = [
  '.claude/rules/demo.md',
  'docs-old/guide.md',
  'docs/guide.md',
  'hooks/demo/alone.ts',
  'package-lock.json',
  'package.json',
];

test('selects a test that reaches the changed file and leaves out one that does not', () => {
  const reach = makeReach({
    reachers: [['hooks/demo/one.ts', [ALPHA]], ['hooks/demo/two.ts', [BETA]]],
  });

  assert.deepEqual(selectTests(reach, [{ kind: 'edited', path: 'hooks/demo/one.ts' }]), {
    kind: 'some',
    tests: [ALPHA],
  });
});

test('selects every test whose reach holds the changed file, sorted', () => {
  const reach = makeReach({ reachers: [['hooks/demo/one.ts', [GAMMA, ALPHA]]] });

  assert.deepEqual(selectTests(reach, [{ kind: 'edited', path: 'hooks/demo/one.ts' }]), {
    kind: 'some',
    tests: [ALPHA, GAMMA],
  });
});

test('selects a changed test file by itself', () => {
  const reach = makeReach({});

  assert.deepEqual(selectTests(reach, [{ kind: 'edited', path: BETA }]), {
    kind: 'some',
    tests: [BETA],
  });
});

test('selects an untracked new test file by itself', () => {
  const reach = makeReach({ kinds: [['tests/demo/new.test.ts', 'text']] });

  assert.deepEqual(selectTests(reach, [{ kind: 'edited', path: 'tests/demo/new.test.ts' }]), {
    kind: 'some',
    tests: ['tests/demo/new.test.ts'],
  });
});

test('adds the tests of unknown reach to a selection', () => {
  const reach = makeReach({ reachers: [['hooks/demo/one.ts', [ALPHA]]], unknown: [GAMMA] });

  assert.deepEqual(selectTests(reach, [{ kind: 'edited', path: 'hooks/demo/one.ts' }]), {
    kind: 'some',
    tests: [ALPHA, GAMMA],
  });
});

test('adds the tests of unknown reach to a changed test file', () => {
  const reach = makeReach({ unknown: [GAMMA] });

  assert.deepEqual(selectTests(reach, [{ kind: 'edited', path: ALPHA }]), {
    kind: 'some',
    tests: [ALPHA, GAMMA],
  });
});

test('runs every test file when package.json changes', () => {
  const change = { kind: 'edited', path: 'package.json' } as const;
  const reach = makeReach({ reachers: [['package.json', [ALPHA]]] });

  assert.deepEqual(selectTests(reach, [change]), {
    kind: 'all',
    tests: EVERY_TEST,
    fallBacks: [{ reason: 'kind', change }],
  });
});

test('runs every test file when package-lock.json changes', () => {
  const change = { kind: 'edited', path: 'package-lock.json' } as const;
  const reach = makeReach({});

  assert.deepEqual(selectTests(reach, [change]), {
    kind: 'all',
    tests: EVERY_TEST,
    fallBacks: [{ reason: 'kind', change }],
  });
});

test('runs every test file when a symbolic link changes, even one a test reaches', () => {
  const change = { kind: 'edited', path: 'plugins/demo/runtime' } as const;
  const reach = makeReach({
    kinds: [['plugins/demo/runtime', 'link']],
    reachers: [['plugins/demo/runtime', [ALPHA]]],
  });

  assert.deepEqual(selectTests(reach, [change]), {
    kind: 'all',
    tests: EVERY_TEST,
    fallBacks: [{ reason: 'kind', change }],
  });
});

test('runs every test file when a file that is not text changes', () => {
  const change = { kind: 'edited', path: 'docs/public/logo.png' } as const;
  const reach = makeReach({ kinds: [['docs/public/logo.png', 'other']] });

  assert.deepEqual(selectTests(reach, [change]), {
    kind: 'all',
    tests: EVERY_TEST,
    fallBacks: [{ reason: 'kind', change }],
  });
});

test('runs every test file when a file is deleted', () => {
  const change = { kind: 'deleted', path: 'hooks/demo/gone.ts' } as const;
  const reach = makeReach({});

  assert.deepEqual(selectTests(reach, [change]), {
    kind: 'all',
    tests: EVERY_TEST,
    fallBacks: [{ reason: 'deleted-or-renamed', change }],
  });
});

test('runs every test file when a deleted docs page is the only change', () => {
  const change = { kind: 'deleted', path: 'docs/gone.md' } as const;
  const reach = makeReach({});

  assert.deepEqual(selectTests(reach, [change]), {
    kind: 'all',
    tests: EVERY_TEST,
    fallBacks: [{ reason: 'deleted-or-renamed', change }],
  });
});

test('runs every test file when a file is renamed, even to a path a test reaches', () => {
  const change = {
    kind: 'renamed',
    path: 'hooks/demo/one.ts',
    previous: 'hooks/demo/old.ts',
  } as const;
  const reach = makeReach({ reachers: [['hooks/demo/one.ts', [ALPHA]]] });

  assert.deepEqual(selectTests(reach, [change]), {
    kind: 'all',
    tests: EVERY_TEST,
    fallBacks: [{ reason: 'deleted-or-renamed', change }],
  });
});

test('runs every test file when a product file no test reaches changes', () => {
  const change = { kind: 'edited', path: 'hooks/demo/alone.ts' } as const;
  const reach = makeReach({ reachers: [['hooks/demo/one.ts', [ALPHA]]] });

  assert.deepEqual(selectTests(reach, [change]), {
    kind: 'all',
    tests: EVERY_TEST,
    fallBacks: [{ reason: 'unreached', change }],
  });
});

test('runs every test file when a changed path is not in the tree', () => {
  const change = { kind: 'edited', path: 'hooks/demo/missing.ts' } as const;
  const reach = makeReach({});

  assert.deepEqual(selectTests(reach, [change]), {
    kind: 'all',
    tests: EVERY_TEST,
    fallBacks: [{ reason: 'absent-today', change }],
  });
});

test('adds nothing for a docs page no test reaches', () => {
  const reach = makeReach({ reachers: [['hooks/demo/one.ts', [ALPHA]]], unknown: [GAMMA] });

  assert.deepEqual(selectTests(reach, [
    { kind: 'edited', path: 'hooks/demo/one.ts' },
    { kind: 'edited', path: 'docs/guide.md' },
  ]), {
    kind: 'some',
    tests: [ALPHA, GAMMA],
  });
});

test('adds nothing for a rule file no test reaches', () => {
  const reach = makeReach({ reachers: [['hooks/demo/one.ts', [ALPHA]]] });

  assert.deepEqual(selectTests(reach, [
    { kind: 'edited', path: 'hooks/demo/one.ts' },
    { kind: 'edited', path: '.claude/rules/demo.md' },
  ]), {
    kind: 'some',
    tests: [ALPHA],
  });
});

test('selects the tests that reach a docs page', () => {
  const reach = makeReach({ reachers: [['docs/guide.md', [BETA]]] });

  assert.deepEqual(selectTests(reach, [{ kind: 'edited', path: 'docs/guide.md' }]), {
    kind: 'some',
    tests: [BETA],
  });
});

test('runs every test file for an unreached docs page beside an unreached product file', () => {
  const docs = { kind: 'edited', path: 'docs/guide.md' } as const;
  const product = { kind: 'edited', path: 'hooks/demo/alone.ts' } as const;
  const reach = makeReach({});

  assert.deepEqual(selectTests(reach, [docs, product]), {
    kind: 'all',
    tests: EVERY_TEST,
    fallBacks: [{ reason: 'unreached', change: product }, { reason: 'unreached', change: docs }],
  });
});

test('does not waive a file whose path only starts like docs', () => {
  const change = { kind: 'edited', path: 'docs-old/guide.md' } as const;
  const reach = makeReach({});

  assert.deepEqual(selectTests(reach, [change]), {
    kind: 'all',
    tests: EVERY_TEST,
    fallBacks: [{ reason: 'unreached', change }],
  });
});

test('ranks a file kind before a move, a missing path and an unreached file', () => {
  const unreached = { kind: 'edited', path: 'hooks/demo/alone.ts' } as const;
  const missing = { kind: 'edited', path: 'hooks/demo/missing.ts' } as const;
  const deleted = { kind: 'deleted', path: 'hooks/demo/gone.ts' } as const;
  const runner = { kind: 'edited', path: 'package.json' } as const;
  const reach = makeReach({});

  assert.deepEqual(selectTests(reach, [unreached, missing, deleted, runner]), {
    kind: 'all',
    tests: EVERY_TEST,
    fallBacks: [
      { reason: 'kind', change: runner },
      { reason: 'deleted-or-renamed', change: deleted },
      { reason: 'absent-today', change: missing },
      { reason: 'unreached', change: unreached },
    ],
  });
});

test('selects the tests of unknown reach for a docs page no test reaches', () => {
  const reach = makeReach({ unknown: [GAMMA] });

  assert.deepEqual(selectTests(reach, [{ kind: 'edited', path: 'docs/guide.md' }]), {
    kind: 'some',
    tests: [GAMMA],
  });
});

test('never selects no test, even for a docs page alone with no test of unknown reach', () => {
  const reach = makeReach({});

  assert.notDeepEqual(selectTests(reach, [{ kind: 'edited', path: 'docs/guide.md' }]).tests, []);
});

test('runs every test file, for its own reason, when the selection would hold none', () => {
  const reach = makeReach({});

  assert.deepEqual(selectTests(reach, [{ kind: 'edited', path: 'docs/guide.md' }]), {
    kind: 'all',
    tests: EVERY_TEST,
    fallBacks: [{ reason: 'empty' }],
  });
});

test('runs every test file when a file changes its type, even a text file a test reaches', () => {
  const change = { kind: 'retyped', path: 'hooks/demo/one.ts' } as const;
  const reach = makeReach({ reachers: [['hooks/demo/one.ts', [ALPHA]]] });

  assert.deepEqual(selectTests(reach, [change]), {
    kind: 'all',
    tests: EVERY_TEST,
    fallBacks: [{ reason: 'kind', change }],
  });
});

test('judges a changed .test.ts file outside tests/ as a product file, not as a test', () => {
  const reach = makeReach({ reachers: [['hooks/demo/one.test.ts', [ALPHA]]] });

  assert.deepEqual(selectTests(reach, [{ kind: 'edited', path: 'hooks/demo/one.test.ts' }]), {
    kind: 'some',
    tests: [ALPHA],
  });
});

// A reach of the three demo tests over a tree of text files: the tests, the
// paths the cases change but for the missing ones, and the files a test
// reaches; kinds adds paths or gives others.
function makeReach({ kinds = [], reachers = [], unknown = [] }: {
  kinds?: readonly (readonly [string, FileKind])[];
  reachers?: readonly (readonly [string, readonly string[]])[];
  unknown?: readonly string[];
}): Reach {
  const texts = [...EVERY_TEST, ...TREE_TEXTS, ...reachers.map(([path]) => path)]
    .map((path) => [path, 'text'] as const);

  return {
    tests: EVERY_TEST,
    kinds: new Map([...texts, ...kinds]),
    reachers: new Map(reachers.map(([path, tests]) => [path, new Set(tests)])),
    unknown,
  };
}
