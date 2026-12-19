import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { makeTempFiles, type TempFile } from '../../helpers/make-temp-repo.ts';
import { runGit } from '../../helpers/run-git.ts';
import { LIST_FILE, findRootSpellings } from './find-root-spellings.ts';

const VOCABULARY: TempFile = {
  path: 'hooks/shared/store/layout/vocabulary.json',
  text: JSON.stringify({
    forms: [],
    breaches: [],
    parts: ['machine-store'],
    rootNames: ['.yapus', '.claude', '.codex', '.config/yapus'],
  }),
};
const MODULE = 'hooks/shared/get-store.ts';
const D2 = "is not allowed here; write the form of the plan's D2";

// The count found in a file and the count the list holds for it.
type Counts = readonly [number, number];

test('counts each root name in a TypeScript string literal', (t) => {
  const root = makeRepo(t, [], [
    {
      path: MODULE,
      text: "export const names = ['.yapus', '.claude', '.codex', '.config/yapus'];\n",
    },
  ]);

  assert.deepEqual(findRootSpellings(root, undefined), [
    found(MODULE, '.claude', [1, 0]),
    found(MODULE, '.codex', [1, 0]),
    found(MODULE, '.config/yapus', [1, 0]),
    found(MODULE, '.yapus', [1, 0]),
  ]);
});

test('counts each root name in a TypeScript template literal', (t) => {
  const root = makeRepo(t, [], [{
    path: MODULE,
    text: 'export const getNames = (home: string): string =>\n'
      + '  `${ home }/.yapus ${ home }/.claude/x ${ home }/.codex ${ home }/.config/yapus`;\n',
  }]);

  assert.deepEqual(findRootSpellings(root, undefined), [
    found(MODULE, '.claude', [1, 0]),
    found(MODULE, '.codex', [1, 0]),
    found(MODULE, '.config/yapus', [1, 0]),
    found(MODULE, '.yapus', [1, 0]),
  ]);
});

test('counts each root name in a TypeScript regex literal', (t) => {
  const root = makeRepo(t, [], [{
    path: MODULE,
    text: 'export const STORE = /^(?:\\.yapus|\\.claude|\\.codex|\\.config\\/yapus)\\//u;\n',
  }]);

  assert.deepEqual(findRootSpellings(root, undefined), [
    found(MODULE, '.claude', [1, 0]),
    found(MODULE, '.codex', [1, 0]),
    found(MODULE, '.config/yapus', [1, 0]),
    found(MODULE, '.yapus', [1, 0]),
  ]);
});

test('counts a root name in a shell comment, a JSON value and a .js and .mjs line', (t) => {
  const root = makeRepo(t, [], [
    { path: 'hooks/claude/step.sh', text: '# reads $HOME/.yapus/active.json\n' },
    { path: 'plugins/memento/hooks/hooks.json', text: '{ "if": "Write(**/.yapus/plans/**)" }\n' },
    { path: 'plugins/contextus/workflows/dive.js', text: "const PREFIX = '.claude/';\n" },
    { path: 'plugins/contextus/workflows/dive.mjs', text: "const HOME = '~/.codex';\n" },
  ]);

  assert.deepEqual(findRootSpellings(root, undefined), [
    found('hooks/claude/step.sh', '.yapus', [1, 0]),
    found('plugins/contextus/workflows/dive.js', '.claude', [1, 0]),
    found('plugins/contextus/workflows/dive.mjs', '.codex', [1, 0]),
    found('plugins/memento/hooks/hooks.json', '.yapus', [1, 0]),
  ]);
});

test('names a file whose count is above its listed count', (t) => {
  const root = makeRepo(t, [entry(MODULE, '.yapus', 1)], [
    { path: MODULE, text: "export const paths = ['.yapus/a', '.yapus/b'];\n" },
  ]);

  assert.deepEqual(findRootSpellings(root, undefined), [found(MODULE, '.yapus', [2, 1])]);
});

test('names a file whose count is below its listed count', (t) => {
  const root = makeRepo(t, [entry(MODULE, '.yapus', 2)], [
    { path: MODULE, text: "export const paths = ['.yapus/a'];\n" },
  ]);

  assert.deepEqual(findRootSpellings(root, undefined), [found(MODULE, '.yapus', [1, 2])]);
});

test('names a listed count above the count the list holds at the base', (t) => {
  const root = makeRepo(t, [entry(MODULE, '.yapus', 1)], [
    { path: MODULE, text: "export const paths = ['.yapus/a'];\n" },
  ]);
  const base = commitAll(root);

  writeFileSync(join(root, MODULE), "export const paths = ['.yapus/a', '.yapus/b'];\n");
  writeList(root, [entry(MODULE, '.yapus', 2)]);
  commitAll(root);

  assert.deepEqual(findRootSpellings(root, base), [
    `store-layout: ${ MODULE }: .yapus is listed 2 times, more than 1 at ${ base }; `
      + 'the list only shrinks',
  ]);
});

test('passes a root name in a TypeScript comment', (t) => {
  const root = makeRepo(t, [], [{
    path: MODULE,
    text: '// Reads ~/.yapus and ~/.claude.\n/* <home>/.codex */\nexport const STORE = 1;\n',
  }]);

  assert.deepEqual(findRootSpellings(root, undefined), []);
});

test('passes a name that only holds a root name', (t) => {
  const root = makeRepo(t, [], [{
    path: MODULE,
    text: "export const names = ['.claude-plugin', '.yapus-', 'code.claude.com', 'x.yapus'];\n",
  }]);

  assert.deepEqual(findRootSpellings(root, undefined), []);
});

test("passes a file of each type in the layout's folder", (t) => {
  const root = makeRepo(t, [], [
    { path: 'hooks/shared/store/layout/roots.ts', text: "export const roots = ['.yapus'];\n" },
    { path: 'hooks/shared/store/layout/roots.sh', text: '# ~/.yapus\n' },
    { path: 'hooks/shared/store/layout/roots.json', text: '[".claude"]\n' },
    { path: 'hooks/shared/store/layout/roots.js', text: "const root = '.codex';\n" },
    { path: 'hooks/shared/store/layout/roots.mjs', text: "const root = '.config/yapus';\n" },
  ]);

  assert.deepEqual(findRootSpellings(root, undefined), []);
});

test('passes a markdown file', (t) => {
  const root = makeRepo(t, [], [
    {
      path: 'plugins/memento/skills/recall/SKILL.md',
      text: 'Reads `.yapus/memory` and `~/.claude`.\n',
    },
  ]);

  assert.deepEqual(findRootSpellings(root, undefined), []);
});

test('passes an edited line whose count stays', (t) => {
  const root = makeRepo(t, [entry(MODULE, '.yapus', 1)], [
    { path: MODULE, text: "export const path = '.yapus/a';\n" },
  ]);
  const base = commitAll(root);

  writeFileSync(join(root, MODULE), "export const path = '.yapus/b';\n");
  commitAll(root);

  assert.deepEqual(findRootSpellings(root, base), []);
});

test('passes a list that the base does not hold', (t) => {
  const root = makeTempFiles(t, [VOCABULARY]);
  const base = commitAll(root);

  writeFileSync(join(root, MODULE), "export const path = '.yapus/a';\n");
  writeList(root, [entry(MODULE, '.yapus', 1)]);
  commitAll(root);

  assert.deepEqual(findRootSpellings(root, base), []);
});

test('names a given base that is not a commit', (t) => {
  const root = makeRepo(t, [], []);

  commitAll(root);

  assert.deepEqual(findRootSpellings(root, 'no-such-commit'), [
    'store-layout: the base no-such-commit is not a commit in this repository; '
      + 'fetch the full history or set YAPUS_VERSIONS_BASE',
  ]);
});

test('names a missing merge base with main when no base is given', (t) => {
  const root = makeRepo(t, [], []);

  runGit(['symbolic-ref', 'HEAD', 'refs/heads/topic'], root);
  commitAll(root);

  assert.deepEqual(findRootSpellings(root, undefined), [
    'store-layout: the base merge-base of HEAD and main is not a commit in this repository; '
      + 'fetch the full history or set YAPUS_VERSIONS_BASE',
  ]);
});

test('names a missing HEAD~1 when HEAD is the merge base with main', (t) => {
  const root = makeRepo(t, [], []);

  runGit(['symbolic-ref', 'HEAD', 'refs/heads/main'], root);
  commitAll(root);

  assert.deepEqual(findRootSpellings(root, undefined), [
    'store-layout: the base HEAD~1 is not a commit in this repository; '
      + 'fetch the full history or set YAPUS_VERSIONS_BASE',
  ]);
});

test('names an entry of the list outside its form', (t) => {
  const root = makeRepo(t, [{ ...entry(MODULE, '.yapus', 1), reason: 'other', part: 'session' }], [
    { path: MODULE, text: "export const path = '.yapus/a';\n" },
  ]);

  assert.deepEqual(findRootSpellings(root, undefined), [
    `store-layout: allowed-spellings.json: [0].reason: "other" ${ D2 }`,
    `store-layout: allowed-spellings.json: [0].part: "session" ${ D2 }`,
    found(MODULE, '.yapus', [1, 0]),
  ]);
});

test('names a spelling kept by design whose entry does not say why it stays', (t) => {
  const root = makeRepo(t, [{ ...entry(MODULE, '.yapus', 1), part: 'none' }], [
    { path: MODULE, text: "export const path = '.yapus/a';\n" },
  ]);

  assert.deepEqual(findRootSpellings(root, undefined), [
    `store-layout: allowed-spellings.json: [0].stays: nothing ${ D2 }`,
    found(MODULE, '.yapus', [1, 0]),
  ]);
});

test('names a why-it-stays sentence on an entry a part removes', (t) => {
  const root = makeRepo(t, [{ ...entry(MODULE, '.yapus', 1), stays: 'prose' }], [
    { path: MODULE, text: "export const path = '.yapus/a';\n" },
  ]);

  assert.deepEqual(findRootSpellings(root, undefined), [
    `store-layout: allowed-spellings.json: [0].stays: "prose" ${ D2 }`,
    found(MODULE, '.yapus', [1, 0]),
  ]);
});

test('passes a spelling kept by design whose entry says why it stays', (t) => {
  const root = makeRepo(t, [{
    ...entry(MODULE, '.yapus', 1),
    part: 'none',
    stays: 'a path function no part changes',
  }], [{ path: MODULE, text: "export const path = '.yapus/a';\n" }]);

  assert.deepEqual(findRootSpellings(root, undefined), []);
});

function found(file: string, rootName: string, [foundCount, listedCount]: Counts): string {
  return `store-layout: ${ file }: ${ rootName } is found ${ String(foundCount) } times and `
    + `listed ${ String(listedCount) } times; update allowed-spellings.json`;
}

function entry(file: string, rootName: string, count: number): Record<string, unknown> {
  return { file, root: rootName, count, reason: 'path', part: 'machine-store' };
}

function makeRepo(
  t: TestContext,
  entries: readonly object[],
  files: readonly TempFile[],
): string {
  return makeTempFiles(t, [
    VOCABULARY,
    { path: LIST_FILE, text: JSON.stringify(entries) },
    ...files,
  ]);
}

function writeList(root: string, entries: readonly object[]): void {
  mkdirSync(dirname(join(root, LIST_FILE)), { recursive: true });
  writeFileSync(join(root, LIST_FILE), JSON.stringify(entries));
}

function commitAll(root: string): string {
  runGit(['add', '--all'], root);
  runGit(['commit', '--quiet', '--allow-empty', '--message', 'change'], root);

  return runGit(['rev-parse', 'HEAD'], root).trim();
}
