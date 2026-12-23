import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TreeIndex } from '../find-hops.ts';
import { findReads } from './find-reads.ts';

const TEST = 'tests/demo/run.test.ts';
const STANDARDS: readonly string[] = ['standards/CODE.md', 'standards/GIT.md'];
const DOCS: readonly string[] = ['docs/.vitepress/config.ts', 'docs/guide.md'];
const PLUGIN: readonly string[] = [
  'plugins/demo/.claude-plugin/plugin.json',
  'plugins/demo/a.json',
  'plugins/demo/skills/one/SKILL.md',
];
const HOOKS: readonly string[] = ['hooks/demo/a.ts'];
const GIT_HOOKS: readonly string[] = ['hooks/git/branch/main.ts', 'hooks/git/commit-msg'];
const RULES: readonly string[] = ['.claude/rules/demo.md'];
const TESTS: readonly string[] = [TEST, 'tests/demo/b.ts'];
const TREE = makeTree([
  ...STANDARDS, ...DOCS, ...PLUGIN, ...HOOKS, ...GIT_HOOKS, ...RULES, ...TESTS,
]);
const NAMES_ROOT = "const ROOT = join(import.meta.dirname, '..', '..');\n";
const NONE = { paths: [], isUnknown: false };

test('reaches every file of a quoted product folder a test lists from the root', () => {
  const code = `${ NAMES_ROOT }const names = readdirSync(join(ROOT, 'standards'));\n`;

  assert.deepEqual(read(TEST, code), { paths: STANDARDS, isUnknown: false });
});

test('reaches the folder a product file lists through a const built from a parameter', () => {
  const code = "const dir = join(root, 'standards');\nreturn readdirSync(dir).sort();\n";

  assert.deepEqual(read('hooks/demo/a.ts', code), { paths: STANDARDS, isUnknown: false });
});

test('reaches nothing for a listing of a temporary folder, the root named or not', () => {
  const code = `${ NAMES_ROOT }const OUT = mkdtempSync(join(tmpdir(), 'site-'));\n`
    + 'readdirSync(OUT);\n';

  assert.deepEqual(read(TEST, code), NONE);
});

test('marks a listing of the root as unknown', () => {
  assert.deepEqual(read(TEST, `${ NAMES_ROOT }const paths = listFiles(ROOT, '.ts');\n`), {
    paths: [],
    isUnknown: true,
  });
});

test('reads a listing of a value built right after the root as outside the repository', () => {
  const code = `${ NAMES_ROOT }const names = readdirSync(join(ROOT, folder));\n`;

  assert.deepEqual(read(TEST, code), NONE);
});

test('reads a listing of a parameter as outside the repository, the root named or not', () => {
  assert.deepEqual(read(TEST, `${ NAMES_ROOT }const names = readdirSync(fixture.root);\n`), NONE);
});

test('reaches every file of a quoted product folder a program is started on', () => {
  const code = "spawnSync(process.execPath, [VITEPRESS, 'build', 'docs', '--outDir', out]);\n";

  assert.deepEqual(read(TEST, code), { paths: DOCS, isUnknown: false });
});

test('reaches every file of a product folder a program with an input is started on', () => {
  const code = "spawnWithInput('demo', ['docs'], { input });\nexecWithInput('demo', [], {});\n";

  assert.deepEqual(read(TEST, code), { paths: DOCS, isUnknown: false });
});

test('reads a program argument past a string that holds a bracket and a comma', () => {
  const code = "execFileSync('demo', ['),', 'docs'], { cwd: ROOT });\n";

  assert.deepEqual(read(TEST, code), { paths: DOCS, isUnknown: false });
});

test('reaches the git hooks from a test that has git run them', () => {
  const code = "runGit(['config', 'core.hooksPath', HOOKS], repo);\n";

  assert.deepEqual(read(TEST, code), { paths: GIT_HOOKS, isUnknown: false });
  assert.deepEqual(read('hooks/demo/a.ts', code), NONE);
});

test('reaches nothing for a program started on a folder the tree does not hold', () => {
  assert.deepEqual(read(TEST, "spawnSync('git', ['add', 'repo']);\n"), NONE);
});

test('reaches every file under a product folder a join from the root ends in a name under', () => {
  const code = "const file = join(ROOT, 'plugins', 'demo', name);\n";

  assert.deepEqual(read(TEST, code), { paths: PLUGIN, isUnknown: false });
});

test('reaches the files under a product folder a join from its own folder can name', () => {
  const code = "const file = join(import.meta.dirname, '..', '..', 'hooks', 'demo', name);\n";

  assert.deepEqual(read(TEST, code), { paths: HOOKS, isUnknown: false });
});

test('reaches only the files a join that ends in a template can name', () => {
  const code = "const file = join(ROOT, 'plugins', name, `${ base }.json`);\n";

  assert.deepEqual(read(TEST, code), {
    paths: ['plugins/demo/.claude-plugin/plugin.json', 'plugins/demo/a.json'],
    isUnknown: false,
  });
});

test('reaches only the files a join with quoted segments after a name can name', () => {
  const code = "const info = join(SOURCE, 'plugins', name, '.claude-plugin/plugin.json');\n";

  assert.deepEqual(read('hooks/demo/a.ts', code), {
    paths: ['plugins/demo/.claude-plugin/plugin.json'],
    isUnknown: false,
  });
});

test('reaches every file under a product folder a template from the root names', () => {
  const code = 'const file = `${ROOT}/plugins/demo/${name}`;\n';

  assert.deepEqual(read(TEST, code), { paths: PLUGIN, isUnknown: false });
});

test('reaches nothing for a join of quoted segments only', () => {
  assert.deepEqual(read(TEST, "const folder = join(ROOT, 'plugins', 'demo');\n"), NONE);
});

test('reaches nothing for a join from a temporary folder', () => {
  const code = "const dir = mkdtempSync(join(tmpdir(), 'demo-'));\n"
    + "const file = join(dir, 'plugins', 'demo', name);\n";

  assert.deepEqual(read(TEST, code), NONE);
});

test('reads a join from a parameter as a join from the root', () => {
  const code = "const file = join(dir, 'plugins', 'demo', name);\n";

  assert.deepEqual(read('hooks/demo/a.ts', code), { paths: PLUGIN, isUnknown: false });
});

test('reads a listing and a read of the same join from a parameter alike', () => {
  const listing = read('hooks/demo/a.ts', "readdirSync(join(root, 'plugins', 'demo'));\n");
  const built = read('hooks/demo/a.ts', "readFileSync(join(root, 'plugins', 'demo', name));\n");

  assert.deepEqual([listing.paths, built.paths], [PLUGIN, PLUGIN]);
});

test('reaches the files under a folder under tests/ a join from the root can name', () => {
  const code = "const file = join(ROOT, 'tests', 'demo', name);\n";

  assert.deepEqual(read(TEST, code), { paths: TESTS, isUnknown: false });
});

test('reads the constants a listing joins through their definitions, one line or several', () => {
  const code = "const STANDARDS_DIR = 'standards';\nconst RULES_DIR = join(\n  '.claude',\n"
    + "  'rules',\n);\nreaddirSync(join(root, RULES_DIR));\n"
    + 'readdirSync(join(root, STANDARDS_DIR));\n';

  assert.deepEqual(read('tests/demo/b.ts', code), {
    paths: [...RULES, ...STANDARDS],
    isUnknown: false,
  });
});

test('reads a listed constant through a definition over several lines', () => {
  const code = "const DIR = join(\n  ROOT,\n  'standards',\n);\nconst names = readdirSync(DIR);\n";

  assert.deepEqual(read(TEST, code), { paths: STANDARDS, isUnknown: false });
});

test('reaches nothing for a listing through a constant another file defines', () => {
  const code = "import { RULES_DIR } from './names.ts';\nreaddirSync(join(root, RULES_DIR));\n";

  assert.deepEqual(read('tests/demo/b.ts', code), NONE);
});

test('reads nothing from a shell script, even one that lists the files git keeps', () => {
  assert.deepEqual(read('hooks/demo/check.sh', 'git ls-files -z --cached\n'), NONE);
});

function read(path: string, code: string): ReturnType<typeof findReads> {
  return findReads({ path, text: code, code }, TREE);
}

// The index of a tree of text files: every folder with the files under it.
function makeTree(paths: readonly string[]): TreeIndex {
  const pairs = paths.flatMap((path) => path.split('/').slice(0, -1)
    .reduce<string[]>((folders, part) => [...folders, [...folders.slice(-1), part].join('/')], [])
    .map((folder) => ({ folder, path })));
  const folders = Map.groupBy(pairs, ({ folder }) => folder);

  return {
    files: new Set(paths),
    folders: new Map([...folders].map(([folder, members]) =>
      [folder, members.map((member) => member.path)])),
    baseNames: new Map(),
    links: new Map(),
    pluginFiles: new Map(),
  };
}
