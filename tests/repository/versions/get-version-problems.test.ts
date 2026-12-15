import assert from 'node:assert/strict';
import { appendFileSync, chmodSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { makeTempFiles, type TempFile } from '../../helpers/make-temp-repo.ts';
import { runGit } from '../../helpers/run-git.ts';
import { getVersionProblems } from './get-version-problems.ts';

const MARKETPLACE = '.claude-plugin/marketplace.json';
const ORDO_ENTRY = '{ "name": "ordo", "source": "./plugins/ordo" }';
const ORDO_MANIFEST = 'plugins/ordo/.claude-plugin/plugin.json';
const MACHINE = 'hooks/ordo/machine/main.ts';
const MACHINE_TEXT = "import { getA } from '../../shared/get-a.ts';\n\ngetA();\n";
const COMMIT_MSG = 'hooks/git/commit-msg';
const SUBJECT = 'hooks/git/subject/main.ts';
const STANDARD = 'standards/CODE.md';
const MISSING_BASE_HINT = 'fetch the full history or set YAPUS_VERSIONS_BASE';
const FILES: readonly TempFile[] = [
  { path: MARKETPLACE, text: `{ "plugins": [${ ORDO_ENTRY }] }\n` },
  { path: ORDO_MANIFEST, text: '{ "name": "ordo", "version": "0.17.4" }\n' },
  {
    path: 'plugins/ordo/skills/machine/SKILL.md',
    text: '!`bash "$ROOT/runtime/run.sh" ordo/machine machine`\n',
  },
  {
    path: 'plugins/ordo/hooks/hooks.json',
    text: '{ "command": "bash \\"$ROOT/runtime/run.sh\\" claude/ordo/check \\"$ROOT\\"" }\n',
  },
  { path: 'hooks/run.sh', text: '#!/usr/bin/env bash\n' },
  { path: MACHINE, text: MACHINE_TEXT },
  { path: 'hooks/ordo/machine/hook-files.json', text: '["git/commit-msg"]\n' },
  { path: 'hooks/ordo/machine/machine.md', text: 'The machine text.\n' },
  { path: 'hooks/ordo/machine/samples/sample.md', text: 'A sample.\n' },
  { path: 'hooks/claude/ordo/check/main.ts', text: 'export {};\n' },
  { path: 'hooks/shared/get-a.ts', text: 'export const getA = (): number => 1;\n' },
  { path: 'hooks/shared/get-b.ts', text: 'export const getB = (): number => 2;\n' },
  { path: 'hooks/shared/catalogs/scopes.json', text: '["ordo"]\n' },
  { path: COMMIT_MSG, text: '#!/usr/bin/env bash\n' },
  { path: SUBJECT, text: 'export {};\n' },
  { path: STANDARD, text: '# Code\n' },
];

test('names an ordo program and an installed git hook changed with the version kept', (t) => {
  const root = makeRepo(t);
  const base = commitAll(root);

  change(root, [MACHINE, COMMIT_MSG]);
  commitAll(root);

  assert.deepEqual(getVersionProblems(root, base), [
    'ordo: hooks/git/commit-msg changed and the version stays 0.17.4',
    'ordo: hooks/ordo/machine/main.ts changed and the version stays 0.17.4',
  ]);
});

test('passes a change that raises the version of the plugin it reaches', (t) => {
  const root = makeRepo(t);
  const base = commitAll(root);

  change(root, [MACHINE, COMMIT_MSG]);
  writeFileSync(join(root, ORDO_MANIFEST), '{ "name": "ordo", "version": "0.17.5" }\n');
  commitAll(root);

  assert.deepEqual(getVersionProblems(root, base), []);
});

test('names an imported module, a file beside the program and the runner', (t) => {
  const root = makeRepo(t);
  const base = commitAll(root);

  change(root, ['hooks/shared/get-a.ts', 'hooks/ordo/machine/machine.md', 'hooks/run.sh']);
  commitAll(root);

  assert.deepEqual(getVersionProblems(root, base), [
    'ordo: hooks/ordo/machine/machine.md changed and the version stays 0.17.4',
    'ordo: hooks/run.sh changed and the version stays 0.17.4',
    'ordo: hooks/shared/get-a.ts changed and the version stays 0.17.4',
  ]);
});

test('names a program that a hook registration runs', (t) => {
  const root = makeRepo(t);
  const base = commitAll(root);

  change(root, ['hooks/claude/ordo/check/main.ts']);
  commitAll(root);

  assert.deepEqual(getVersionProblems(root, base), [
    'ordo: hooks/claude/ordo/check/main.ts changed and the version stays 0.17.4',
  ]);
});

test('passes a change beside the reach, below it and behind the runtime link', (t) => {
  const root = makeRepo(t);
  const base = commitAll(root);

  change(root, [
    'hooks/ordo/machine/samples/sample.md',
    'hooks/shared/get-b.ts',
    'hooks/shared/catalogs/scopes.json',
    SUBJECT,
  ]);
  commitAll(root);

  assert.deepEqual(getVersionProblems(root, base), []);
});

test('names a file that a link of the plugin other than the runtime link leads to', (t) => {
  const root = makeRepo(t);
  const base = commitAll(root);

  change(root, [STANDARD]);
  commitAll(root);

  assert.deepEqual(getVersionProblems(root, base), [
    'ordo: standards/CODE.md changed and the version stays 0.17.4',
  ]);
});

test('names an installed file whose mode alone changes', (t) => {
  const root = makeRepo(t);
  const base = commitAll(root);

  chmodSync(join(root, COMMIT_MSG), 0o755);
  commitAll(root);

  assert.deepEqual(getVersionProblems(root, base), [
    'ordo: hooks/git/commit-msg changed and the version stays 0.17.4',
  ]);
});

test('names a program that a reached module names as a path string', (t) => {
  const root = makeRepo(t);

  writeFileSync(join(root, MACHINE), `${ MACHINE_TEXT }export const SUBJECT = 'git/subject';\n`);
  const base = commitAll(root);

  change(root, [SUBJECT]);
  commitAll(root);

  assert.deepEqual(getVersionProblems(root, base), [
    'ordo: hooks/git/subject/main.ts changed and the version stays 0.17.4',
  ]);
});

test('names a catalog that a reached module reads by a path from its own location', (t) => {
  const root = makeRepo(t);

  addTopPlugin(root);
  writeFiles(root, [
    { path: 'hooks/claude/top/main.ts', text: "import './rules/read-catalogs.ts';\n" },
    {
      path: 'hooks/claude/top/rules/read-catalogs.ts',
      text: [
        'export const CATALOGS = join(',
        "  import.meta.dirname, '..', '..', '..', 'shared', 'catalogs',",
        ');',
        '',
      ].join('\n'),
    },
  ]);
  const base = commitAll(root);

  change(root, ['hooks/shared/catalogs/scopes.json']);
  commitAll(root);

  assert.deepEqual(getVersionProblems(root, base), [
    'top: hooks/shared/catalogs/scopes.json changed and the version stays 1.0.0',
  ]);
});

test('names a template under the directory a reached module joins a name to', (t) => {
  const root = makeRepo(t);
  const template = 'hooks/ordo/machine/files/typescript/eslint.config.ts';

  writeFiles(root, [
    { path: MACHINE, text: `${ MACHINE_TEXT }import './files/read-templates.ts';\n` },
    {
      path: 'hooks/ordo/machine/files/read-templates.ts',
      text: [
        'export const readBase = (name: string): string =>',
        "  readFileSync(join(import.meta.dirname, 'typescript', name), 'utf8');",
        '',
      ].join('\n'),
    },
    { path: template, text: 'export default [];\n' },
  ]);
  const base = commitAll(root);

  change(root, [template]);
  commitAll(root);

  assert.deepEqual(getVersionProblems(root, base), [
    `ordo: ${ template } changed and the version stays 0.17.4`,
  ]);
});

test('names only its own files for a plugin without a runtime link', (t) => {
  const root = makeRepo(t);
  const bundleEntry = '{ "name": "bundle", "source": "./plugins/bundle" }';
  const bundleManifest = 'plugins/bundle/.claude-plugin/plugin.json';
  const preload = 'hooks/node-check/main.ts';

  writeFiles(root, [
    { path: MARKETPLACE, text: `{ "plugins": [${ ORDO_ENTRY }, ${ bundleEntry }] }\n` },
    { path: bundleManifest, text: '{ "name": "bundle", "version": "1.0.0" }\n' },
    { path: preload, text: 'export {};\n' },
  ]);
  const base = commitAll(root);

  change(root, ['hooks/run.sh', preload, bundleManifest]);
  commitAll(root);

  assert.deepEqual(getVersionProblems(root, base), [
    'ordo: hooks/node-check/main.ts changed and the version stays 0.17.4',
    'ordo: hooks/run.sh changed and the version stays 0.17.4',
    `bundle: ${ bundleManifest } changed and the version stays 1.0.0`,
  ]);
});

test('names a reached file that the change removes', (t) => {
  const root = makeRepo(t);
  const base = commitAll(root);

  rmSync(join(root, 'hooks/ordo/machine/machine.md'));
  commitAll(root);

  assert.deepEqual(getVersionProblems(root, base), [
    'ordo: hooks/ordo/machine/machine.md changed and the version stays 0.17.4',
  ]);
});

test('skips a plugin that the base does not list', (t) => {
  const root = makeRepo(t);
  const base = commitAll(root);

  addTopPlugin(root);
  commitAll(root);

  assert.deepEqual(getVersionProblems(root, base), []);
});

test('skips a plugin that the change removes', (t) => {
  const root = makeRepo(t);

  addTopPlugin(root);
  const base = commitAll(root);

  writeFileSync(join(root, MARKETPLACE), `{ "plugins": [${ ORDO_ENTRY }] }\n`);
  rmSync(join(root, 'plugins/top'), { recursive: true });
  rmSync(join(root, 'hooks/claude/top'), { recursive: true });
  commitAll(root);

  assert.deepEqual(getVersionProblems(root, base), []);
});

test('takes the merge base with main when no base is given', (t) => {
  const root = makeRepo(t);

  commitAll(root);
  runGit(['checkout', '--quiet', '-b', 'topic'], root);
  change(root, [MACHINE]);
  commitAll(root);
  change(root, ['hooks/shared/catalogs/scopes.json']);
  commitAll(root);

  assert.deepEqual(getVersionProblems(root, undefined), [
    'ordo: hooks/ordo/machine/main.ts changed and the version stays 0.17.4',
  ]);
});

test('takes the commit before HEAD when HEAD is on main', (t) => {
  const root = makeRepo(t);

  commitAll(root);
  change(root, [MACHINE]);
  commitAll(root);
  change(root, [COMMIT_MSG]);
  commitAll(root);

  assert.deepEqual(getVersionProblems(root, undefined), [
    'ordo: hooks/git/commit-msg changed and the version stays 0.17.4',
  ]);
});

test('names the missing commit before the only commit on main', (t) => {
  const root = makeRepo(t);

  commitAll(root);

  assert.deepEqual(getVersionProblems(root, undefined), [
    `versions: the base HEAD~1 is not a commit in this repository; ${ MISSING_BASE_HINT }`,
  ]);
});

test('names a given base that is not a commit in the repository', (t) => {
  const root = makeRepo(t);

  commitAll(root);

  assert.deepEqual(getVersionProblems(root, 'f00d'), [
    `versions: the base f00d is not a commit in this repository; ${ MISSING_BASE_HINT }`,
  ]);
});

test('names the missing merge base when the repository has no main', (t) => {
  const root = makeRepo(t);

  runGit(['symbolic-ref', 'HEAD', 'refs/heads/topic'], root);
  commitAll(root);

  assert.deepEqual(getVersionProblems(root, undefined), [
    `versions: the base merge-base of HEAD and main is not a commit in this repository; ${ MISSING_BASE_HINT }`,
  ]);
});

// A repository on main holding one plugin, ordo, with the runtime link a
// plugin carries and a link to the standards, and nothing committed yet.
function makeRepo(t: TestContext): string {
  const root = makeTempFiles(t, FILES);

  runGit(['symbolic-ref', 'HEAD', 'refs/heads/main'], root);
  symlinkSync('../../hooks', join(root, 'plugins/ordo/runtime'));
  symlinkSync('../../standards', join(root, 'plugins/ordo/standards'));

  return root;
}

function addTopPlugin(root: string): void {
  const topEntry = '{ "name": "top", "source": "./plugins/top" }';
  const topFiles: readonly TempFile[] = [
    { path: MARKETPLACE, text: `{ "plugins": [${ ORDO_ENTRY }, ${ topEntry }] }\n` },
    {
      path: 'plugins/top/.claude-plugin/plugin.json',
      text: '{ "name": "top", "version": "1.0.0" }\n',
    },
    { path: 'plugins/top/skills/top/SKILL.md', text: '!`bash "$ROOT/runtime/run.sh" claude/top`' },
    { path: 'hooks/claude/top/main.ts', text: 'export {};\n' },
  ];

  writeFiles(root, topFiles);
  symlinkSync('../../hooks', join(root, 'plugins/top/runtime'));
}

function writeFiles(root: string, files: readonly TempFile[]): void {
  files.forEach(({ path, text }) => {
    mkdirSync(join(root, dirname(path)), { recursive: true });
    writeFileSync(join(root, path), text);
  });
}

function change(root: string, paths: readonly string[]): void {
  paths.forEach((path) => {
    appendFileSync(join(root, path), '\n');
  });
}

// Commits every file under root and returns the new commit.
function commitAll(root: string): string {
  runGit(['add', '--all'], root);
  runGit(['commit', '--quiet', '--allow-empty', '--message', 'change'], root);

  return runGit(['rev-parse', 'HEAD'], root).trim();
}
