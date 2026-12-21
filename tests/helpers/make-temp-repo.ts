import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { TestContext } from 'node:test';
import { makeTempDir } from './make-temp-dir.ts';
import { runGit } from './run-git.ts';

const GIT_DIRECTORY = '.git';
const TEMPLATE_PREFIX = 'yapus-';
const MAKE_TEMP_REPO_CONFIG: readonly (readonly [string, string])[] = [
  ['user.name', 'yapus test'],
  ['user.email', 'test@example.invalid'],
  ['core.excludesFile', '/dev/null'],
];

// One template repository per config list, made once in this test process.
const templates = new Map<string, string>();

// A fresh temporary directory holding an empty git repository with a local
// identity, removed when the test ends. Its own core.excludesFile is empty, so
// the caller's global excludes, which getCallerGitEnv keeps, hide nothing in it.
export function makeTempRepo(t: TestContext): string {
  const tempRepo = makeTempDir(t);

  initRepo(tempRepo, MAKE_TEMP_REPO_CONFIG);

  return tempRepo;
}

// Leaves in directory, which exists and holds no .git, the .git that
// git init --quiet followed by git config <key> <value> for each pair in order
// would leave, copied from a template so only the first call starts git.
export function initRepo(directory: string, config: readonly (readonly [string, string])[]): void {
  cpSync(join(getTemplate(config), GIT_DIRECTORY), join(directory, GIT_DIRECTORY), {
    recursive: true,
  });
}

export interface TempFile {
  readonly path: string;
  readonly text: string;
}

// A fresh temporary git repository holding each file at its path relative
// to the root, with its directories, removed when the test ends.
export function makeTempFiles(t: TestContext, files: readonly TempFile[]): string {
  const root = makeTempRepo(t);

  for (const { path, text } of files) {
    mkdirSync(join(root, dirname(path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }

  return root;
}

// The template is made by the machine's own git on the file system of the
// test directories, so its probed core settings hold for each copy; it lives
// until this test process exits.
function getTemplate(config: readonly (readonly [string, string])[]): string {
  const key = JSON.stringify(config);
  const known = templates.get(key);

  if (known !== undefined) {
    return known;
  }

  const template = mkdtempSync(join(tmpdir(), TEMPLATE_PREFIX));

  process.once('exit', () => {
    rmSync(template, { recursive: true, force: true });
  });
  runGit(['init', '--quiet'], template);

  for (const [name, value] of config) {
    runGit(['config', name, value], template);
  }

  templates.set(key, template);

  return template;
}
