import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TreeIndex } from './find-hops.ts';
import { findHops } from './find-hops.ts';

const TEST = 'tests/demo/case/run.test.ts';

test('finds a relative import', () => {
  const tree = makeTree(['tests/demo/case/lib.ts']);

  assert.deepEqual(findHops(makeFile(TEST, "import { x } from './lib.ts';\n"), tree), [
    'tests/demo/case/lib.ts',
  ]);
});

test('finds a relative import without its extension', () => {
  const tree = makeTree(['tests/demo/lib.ts']);

  assert.deepEqual(findHops(makeFile(TEST, "import { x } from '../lib';\n"), tree), [
    'tests/demo/lib.ts',
  ]);
});

test('finds the index of an imported folder', () => {
  const tree = makeTree(['tests/demo/case/parts/index.ts']);

  assert.deepEqual(findHops(makeFile(TEST, "import { x } from './parts';\n"), tree), [
    'tests/demo/case/parts/index.ts',
  ]);
});

test('finds a dynamic import', () => {
  const tree = makeTree(['tests/demo/case/lib.ts']);

  assert.deepEqual(findHops(makeFile(TEST, "await import('./lib.ts');\n"), tree), [
    'tests/demo/case/lib.ts',
  ]);
});

test('finds no hop for an import of a package', () => {
  const tree = makeTree(['lib.ts', 'tests/demo/case/lib.ts']);

  assert.deepEqual(findHops(makeFile(TEST, "import { x } from 'lib';\n"), tree), []);
});

test('finds no hop for an import of a file outside the tree', () => {
  const tree = makeTree(['tests/demo/case/other.ts']);

  assert.deepEqual(findHops(makeFile(TEST, "import { x } from './lib.ts';\n"), tree), []);
});

test('finds no hop for an import in a comment', () => {
  const tree = makeTree(['tests/demo/case/lib.ts']);
  const text = "// import { x } from './lib.ts';\n";

  assert.deepEqual(findHops({ path: TEST, text, code: '\n' }, tree), []);
});

test('finds no import in a file that is not code', () => {
  const tree = makeTree(['hooks/demo/lib.ts']);
  const file = makeFile('hooks/demo/notes.md', "import { x } from './lib';\n");

  assert.deepEqual(findHops(file, tree), []);
});

test('finds the program of a hook name', () => {
  const tree = makeTree(['hooks/claude/demo/stop/main.ts']);

  assert.deepEqual(findHops(makeFile(TEST, "runHook('claude/demo/stop');\n"), tree), [
    'hooks/claude/demo/stop/main.ts',
  ]);
});

test('finds the program of a hook name in prose', () => {
  const tree = makeTree(['hooks/git/demo/main.ts']);

  assert.deepEqual(findHops(makeFile('hooks/demo.md', 'Run git/demo first.\n'), tree), [
    'hooks/git/demo/main.ts',
  ]);
});

test('finds no hook program for a hook name inside a longer path', () => {
  const tree = makeTree(['hooks/claude/demo/stop/main.ts']);

  assert.deepEqual(findHops(makeFile(TEST, "read('vendor/claude/demo/stop');\n"), tree), []);
});

test('finds no hook program for a hook name inside a longer word', () => {
  const tree = makeTree(['hooks/codex/demo/main.ts']);

  assert.deepEqual(findHops(makeFile(TEST, "read('mycodex/demo');\n"), tree), []);
});

test('finds a quoted path relative to the file', () => {
  const tree = makeTree(['tests/demo/case/fixtures/input.json']);

  assert.deepEqual(findHops(makeFile(TEST, "read('./fixtures/input.json');\n"), tree), [
    'tests/demo/case/fixtures/input.json',
  ]);
});

test('finds a quoted path from the root of the repository', () => {
  const tree = makeTree(['standards/DEMO.md']);

  assert.deepEqual(findHops(makeFile(TEST, "read('standards/DEMO.md');\n"), tree), [
    'standards/DEMO.md',
  ]);
});

test('finds a quoted path under hooks/', () => {
  const tree = makeTree(['hooks/demo/data.json']);

  assert.deepEqual(findHops(makeFile(TEST, "read('demo/data.json');\n"), tree), [
    'hooks/demo/data.json',
  ]);
});

test('finds no hop for a quoted path the tree does not hold', () => {
  const tree = makeTree(['standards/DEMO.md']);

  assert.deepEqual(findHops(makeFile(TEST, "read('standards/OTHER.md');\n"), tree), []);
});

test('finds no hop for a quoted url', () => {
  const tree = makeTree(['https:/example.com/standards']);

  assert.deepEqual(
    findHops(makeFile(TEST, "fetch('https://example.com/standards');\n"), tree),
    [],
  );
});

test('finds no hop for a node module', () => {
  const tree = makeTree(['node:fs/promises']);

  assert.deepEqual(
    findHops(makeFile(TEST, "import { readFile } from 'node:fs/promises';\n"), tree),
    [],
  );
});

test('finds an unquoted path token', () => {
  const tree = makeTree(['hooks/demo/run.ts']);

  const file = makeFile('hooks/git/demo', 'exec node hooks/demo/run.ts "$@"\n');

  assert.deepEqual(findHops(file, tree), [
    'hooks/demo/run.ts',
  ]);
});

test('finds no hop for a path token under an environment variable', () => {
  const tree = makeTree(['hooks/demo/run.ts']);

  assert.deepEqual(
    findHops(makeFile('hooks/git/demo', 'exec node ${HOME}/hooks/demo/run.ts\n'), tree),
    [],
  );
});

test('finds no hop for a path that climbs out of an environment variable', () => {
  const tree = makeTree(['hooks/demo/run.ts']);
  const file = makeFile('hooks/git/demo', 'exec node ${HOME}/../hooks/demo/run.ts\n');

  assert.deepEqual(findHops(file, tree), []);
});

test('finds a program under the plugin root through its runtime link', () => {
  const tree = makeTree(['hooks/claude/demo/main.ts']);
  const text = '{ "command": "node ${CLAUDE_PLUGIN_ROOT}/runtime/claude/demo/main.ts" }\n';

  assert.deepEqual(findHops(makeFile('plugins/demo/hooks/hooks.json', text), tree), [
    'hooks/claude/demo/main.ts',
  ]);
});

test('finds a program under the bare plugin root', () => {
  const tree = makeTree(['hooks/claude/demo/main.ts']);
  const text = '{ "command": "node ${PLUGIN_ROOT}/claude/demo/main.ts" }\n';

  assert.deepEqual(findHops(makeFile('plugins/demo/hooks.json', text), tree), [
    'hooks/claude/demo/main.ts',
  ]);
});

test('finds no hop under a variable that is not the plugin root', () => {
  const tree = makeTree(['hooks/claude/demo/main.ts']);
  const text = '{ "command": "node ${OTHER_ROOT}/runtime/claude/demo/main.ts" }\n';

  assert.deepEqual(findHops(makeFile('plugins/demo/hooks/hooks.json', text), tree), []);
});

test('finds a path joined from quoted segments', () => {
  const tree = makeTree(['hooks/demo/main.ts']);
  const text = "const program = join(import.meta.dirname, '..', 'hooks', 'demo', 'main.ts');\n";

  assert.deepEqual(findHops(makeFile(TEST, text), tree), ['hooks/demo/main.ts']);
});

test('finds a root path joined from segments whatever parent steps lead them', () => {
  const tree = makeTree(['standards/DEMO.md']);
  const text = "const page = join(dir, '..', '..', 'standards', 'DEMO.md');\n";

  assert.deepEqual(findHops(makeFile(TEST, text), tree), ['standards/DEMO.md']);
});

test('finds a path joined from segments that lead to a folder beside the file\'s', () => {
  const tree = makeTree(['tests/demo/job/main.ts']);
  const code = "const JOB = join(import.meta.dirname, '..', 'job', 'main.ts');\n";

  assert.deepEqual(findHops(makeFile(TEST, code), tree), ['tests/demo/job/main.ts']);
});

test('finds no joined path when a name breaks the quoted segments', () => {
  const tree = makeTree(['standards/DEMO.md']);
  const text = "const page = join(dir, 'standards', name, 'DEMO.md');\n";

  assert.deepEqual(findHops(makeFile(TEST, text), tree), []);
});

test('finds the files a copy of a plugin folder holds', () => {
  const tree = makeTree([], {
    pluginFiles: new Map([['demo', ['plugins/demo/a.json', 'hooks/demo/b.ts']]]),
  });

  assert.deepEqual(findHops(makeFile(TEST, "copy('plugins/demo');\n"), tree), [
    'plugins/demo/a.json',
    'hooks/demo/b.ts',
  ]);
});

test('finds no plugin copy for a folder inside a plugin', () => {
  const tree = makeTree([], {
    pluginFiles: new Map([['demo', ['plugins/demo/a.json']]]),
  });

  assert.deepEqual(findHops(makeFile(TEST, "copy('plugins/demo/skills');\n"), tree), []);
});

test('finds the closest file of a bare file name', () => {
  const tree = makeTree([], {
    baseNames: new Map([['data.json', [
      'tests/demo/case/data.json',
      'tests/demo/data.json',
      'hooks/demo/data.json',
    ]]]),
  });

  assert.deepEqual(findHops(makeFile(TEST, "read('data.json');\n"), tree), [
    'tests/demo/case/data.json',
  ]);
});

test('finds no file of a bare file name that shares one folder only', () => {
  const tree = makeTree([], {
    baseNames: new Map([['data.json', ['tests/other/data.json', 'hooks/demo/data.json']]]),
  });

  assert.deepEqual(findHops(makeFile(TEST, "read('data.json');\n"), tree), []);
});

test('finds a root file of a bare name when the file names the root', () => {
  const tree = makeTree(['.demorc']);
  const text = "const ROOT = findRoot();\nread(join(ROOT, '.demorc'));\n";

  assert.deepEqual(findHops(makeFile(TEST, text), tree), ['.demorc']);
});

test('finds a root file of a bare name when a join climbs to the root', () => {
  const tree = makeTree(['.demorc']);
  const text = "const top = join(import.meta.dirname, '../../..');\nread(join(top, '.demorc'));\n";

  assert.deepEqual(findHops(makeFile(TEST, text), tree), ['.demorc']);
});

test('finds no root file of a bare name when a join stops below the root', () => {
  const tree = makeTree(['.demorc']);
  const text = "const top = join(import.meta.dirname, '../..');\nread(join(top, '.demorc'));\n";

  assert.deepEqual(findHops(makeFile(TEST, text), tree), []);
});

test('follows a link a quoted path goes through', () => {
  const tree = makeTree(['hooks/claude/demo/main.ts'], {
    links: new Map([['plugins/demo/runtime', 'hooks']]),
  });

  const file = makeFile(TEST, "run('plugins/demo/runtime/claude/demo/main.ts');\n");

  assert.deepEqual(findHops(file, tree), [
    'hooks/claude/demo/main.ts',
  ]);
});

test('follows no link a quoted path only starts like', () => {
  const tree = makeTree(['hooks/claude-demo/main.ts'], {
    links: new Map([['plugins/demo/run', 'hooks/claude']]),
  });

  assert.deepEqual(findHops(makeFile(TEST, "run('plugins/demo/run-demo/main.ts');\n"), tree), []);
});

test('finds the files of a folder named three levels deep', () => {
  const tree = makeTree([], {
    folders: new Map([['hooks/demo/repo', ['hooks/demo/repo/a.json', 'hooks/demo/repo/b.md']]]),
  });

  assert.deepEqual(findHops(makeFile(TEST, "copy('hooks/demo/repo');\n"), tree), [
    'hooks/demo/repo/a.json',
    'hooks/demo/repo/b.md',
  ]);
});

test('finds no files of a folder named two levels deep', () => {
  const tree = makeTree([], {
    folders: new Map([['hooks/demo', ['hooks/demo/a.json']]]),
  });

  assert.deepEqual(findHops(makeFile(TEST, "copy('hooks/demo');\n"), tree), []);
});

test('finds no hop to the file itself', () => {
  const tree = makeTree([TEST]);

  assert.deepEqual(findHops(makeFile(TEST, "read('./run.test.ts');\n"), tree), []);
});

// A file whose text holds no comment, so its code is its text.
function makeFile(path: string, text: string): { path: string; text: string; code: string } {
  return { path, text, code: text };
}

function makeTree(files: readonly string[], parts: Partial<TreeIndex> = {}): TreeIndex {
  return {
    files: new Set(files),
    folders: new Map(),
    baseNames: new Map(),
    links: new Map(),
    pluginFiles: new Map(),
    ...parts,
  };
}
