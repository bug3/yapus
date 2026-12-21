import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Reach, TreeFile } from './read-reach.ts';
import { readReach } from './read-reach.ts';

const TEST = 'tests/demo/run.test.ts';
const OTHER_TEST = 'tests/demo/other.test.ts';

test('follows imports to their end', () => {
  const reach = readTree([
    [TEST, "import { a } from './a.ts';\n"],
    ['tests/demo/a.ts', "import { b } from '../../hooks/demo/b.ts';\n"],
    ['hooks/demo/b.ts', "import { c } from './c.ts';\n"],
    ['hooks/demo/c.ts', 'export const c = 1;\n'],
  ]);

  assert.deepEqual(reach.reachers.get('hooks/demo/c.ts'), new Set([TEST]));
});

test('follows a type-only import', () => {
  const reach = readTree([
    [TEST, "import type { Shape } from './shape.ts';\n"],
    [
      'tests/demo/shape.ts',
      "import { unit } from './unit.ts';\nexport type Shape = typeof unit;\n",
    ],
    ['tests/demo/unit.ts', 'export const unit = 1;\n'],
  ]);

  assert.deepEqual(reach.reachers.get('tests/demo/unit.ts'), new Set([TEST]));
});

test('reaches an imported module of a module from every test that imports the module', () => {
  const reach = readTree([
    [TEST, "import { a } from './a.ts';\n"],
    [OTHER_TEST, "import { a } from './a.ts';\n"],
    ['tests/demo/a.ts', "import { b } from './b.ts';\n"],
    ['tests/demo/b.ts', 'export const b = 1;\n'],
  ]);

  assert.deepEqual(reach.reachers.get('tests/demo/b.ts'), new Set([OTHER_TEST, TEST]));
});

test('does not enter another test file', () => {
  const reach = readTree([
    [TEST, "import { shared } from './other.test.ts';\n"],
    [OTHER_TEST, "import { a } from './a.ts';\n"],
    ['tests/demo/a.ts', 'export const a = 1;\n'],
  ]);

  assert.deepEqual([reach.reachers.get(OTHER_TEST), reach.reachers.get('tests/demo/a.ts')], [
    undefined,
    new Set([OTHER_TEST]),
  ]);
});

test('follows the programs a hooks.json under a plugin names', () => {
  const reach = readTree([
    [TEST, "read('plugins/demo/hooks/hooks.json');\n"],
    [
      'plugins/demo/hooks/hooks.json',
      '{ "command": "node ${CLAUDE_PLUGIN_ROOT}/runtime/claude/demo/main.ts" }\n',
    ],
    ['hooks/claude/demo/main.ts', 'export {};\n'],
  ]);

  assert.deepEqual(reach.reachers.get('hooks/claude/demo/main.ts'), new Set([TEST]));
});

test('does not follow the files a docs page names', () => {
  const reach = readTree([
    [TEST, "read('docs/demo/page.md');\n"],
    ['docs/demo/page.md', 'See hooks/demo/main.ts.\n'],
    ['hooks/demo/main.ts', 'export {};\n'],
  ]);
  const page = reach.reachers.get('docs/demo/page.md');
  const program = reach.reachers.get('hooks/demo/main.ts');

  assert.deepEqual([page, program], [new Set([TEST]), undefined]);
});

test('lists the test files under tests/ only, sorted', () => {
  const reach = readTree([
    [TEST, ''],
    [OTHER_TEST, ''],
    ['hooks/demo/main.test.ts', ''],
    ['tests/demo/helper.ts', ''],
  ]);

  assert.deepEqual(reach.tests, [OTHER_TEST, TEST]);
});

test('gives each path of the tree its kind', () => {
  const reach = readTree([
    [TEST, ''],
    ['plugins/demo/runtime', { kind: 'link', target: '../../hooks' }],
    ['docs/logo.png', { kind: 'other' }],
  ]);

  assert.deepEqual(reach.kinds, new Map([
    ['docs/logo.png', 'other'],
    ['plugins/demo/runtime', 'link'],
    [TEST, 'text'],
  ]));
});

test('reaches a program through a link a path goes through', () => {
  const reach = readTree([
    [TEST, "run('plugins/demo/runtime/claude/demo/main.ts');\n"],
    ['plugins/demo/runtime', { kind: 'link', target: '../../hooks' }],
    ['hooks/claude/demo/main.ts', 'export {};\n'],
  ]);

  assert.deepEqual(reach.reachers.get('hooks/claude/demo/main.ts'), new Set([TEST]));
});

test('reaches the product files a test builds a path to at run time', () => {
  const reach = readTree([
    [TEST, "const file = join(ROOT, 'hooks', 'demo', name);\n"],
    ['hooks/demo/main.ts', 'export {};\n'],
  ]);

  const program = reach.reachers.get('hooks/demo/main.ts');

  assert.deepEqual([program, reach.unknown], [new Set([TEST]), []]);
});

test('reaches the product files a helper builds a path to at run time', () => {
  const reach = readTree([
    [TEST, "import { readAll } from './helper.ts';\n"],
    [
      'tests/demo/helper.ts',
      "export const readAll = (name) => read(join(ROOT, 'hooks', 'demo', name));\n",
    ],
    ['hooks/demo/main.ts', 'export {};\n'],
  ]);

  assert.deepEqual(reach.reachers.get('hooks/demo/main.ts'), new Set([TEST]));
});

test('reaches the folder a product file on the way lists', () => {
  const reach = readTree([
    [TEST, "import { select } from '../../hooks/demo/select.ts';\n"],
    [
      'hooks/demo/select.ts',
      "export function select(root) {\n  const dir = join(root, 'standards');\n"
        + '  return readdirSync(dir);\n}\n',
    ],
    ['standards/GIT.md', '# Git\n'],
  ]);

  assert.deepEqual(reach.reachers.get('standards/GIT.md'), new Set([TEST]));
});

test('reaches every file of the folder a test starts a program on', () => {
  const reach = readTree([
    [TEST, "spawnSync(process.execPath, [VITEPRESS, 'build', 'docs']);\n"],
    ['docs/.vitepress/config.ts', 'export default {};\n'],
  ]);

  assert.deepEqual(reach.reachers.get('docs/.vitepress/config.ts'), new Set([TEST]));
});

test('lists a test as of unknown reach when a file on its way lists an unnamed folder', () => {
  const reach = readTree([
    [TEST, "import { list } from '../../hooks/demo/list.ts';\n"],
    [
      'hooks/demo/list.ts',
      "const ROOT = join(import.meta.dirname, '..', '..');\n"
        + 'export const list = () => readdirSync(ROOT);\n',
    ],
  ]);

  assert.deepEqual(reach.unknown, [TEST]);
});

test('follows a .test.ts module outside tests/, which is no test file', () => {
  const reach = readTree([
    [TEST, "import { a } from '../../hooks/demo/a.test.ts';\n"],
    ['hooks/demo/a.test.ts', "import { b } from './b.ts';\n"],
    ['hooks/demo/b.ts', 'export const b = 1;\n'],
  ]);

  assert.deepEqual(reach.reachers.get('hooks/demo/b.ts'), new Set([TEST]));
});

test('lists every test under tests/repository/ as of unknown reach, listing or not', () => {
  const reach = readTree([
    ['tests/repository/demo/demo.test.ts', "import { a } from './a.ts';\n"],
    ['tests/repository/demo/a.ts', 'export const a = 1;\n'],
    [TEST, ''],
  ]);

  assert.deepEqual(reach.unknown, ['tests/repository/demo/demo.test.ts']);
});

test('does not see a shell script on the way of a test that runs git ls-files', () => {
  const reach = readTree([
    [TEST, "spawnSync('bash', [join(ROOT, 'hooks', 'demo', 'check.sh')]);\n"],
    ['hooks/demo/check.sh', '#!/usr/bin/env bash\ngit ls-files -z\n'],
  ]);

  assert.deepEqual(reach.unknown, []);
});

test('does not see a listing through a constant another file defines', () => {
  const reach = readTree([
    [TEST, "import { RULES_DIR } from './names.ts';\nreaddirSync(join(root, RULES_DIR));\n"],
    ['tests/demo/names.ts', "export const RULES_DIR = join('.claude', 'rules');\n"],
    ['.claude/rules/demo.md', '# Demo\n'],
  ]);

  assert.deepEqual([reach.unknown, reach.reachers.get('.claude/rules/demo.md')], [[], undefined]);
});

test('reads each path once', () => {
  const read: string[] = [];

  readReach([TEST, 'tests/demo/a.ts', TEST], (path) => {
    read.push(path);

    return { kind: 'text', text: path === TEST ? "import './a.ts';\n" : '' };
  });

  assert.deepEqual(read.toSorted(), ['tests/demo/a.ts', TEST]);
});

// The reach of a tree given as its paths with their text or their file.
function readTree(entries: readonly (readonly [string, string | TreeFile])[]): Reach {
  const tree = new Map(entries);

  return readReach([...tree.keys()], (path) => {
    const file = tree.get(path) ?? { kind: 'other' };

    return typeof file === 'string' ? { kind: 'text', text: file } : file;
  });
}
