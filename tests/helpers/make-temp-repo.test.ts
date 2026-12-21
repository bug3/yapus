import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { lstatSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { listAllFiles } from './list-files.ts';
import { makeTempDir } from './make-temp-dir.ts';
import { initRepo, makeTempFiles, makeTempRepo } from './make-temp-repo.ts';
import { getCallerGitEnv, runGit } from './run-git.ts';

const SUBPROCESS_TIMEOUT_MS = 10000;
const GIT_DIRECTORY = '.git';

interface GitDirectory {
  readonly modes: readonly (readonly [string, number])[];
  readonly files: readonly (readonly [string, Buffer])[];
}

test('makes an empty git repository', (t) => {
  const tempRepo = makeTempRepo(t);

  assert.equal(runGit(['ls-files'], tempRepo), '');
});

test('gives the repository a local identity', (t) => {
  const tempRepo = makeTempRepo(t);

  assert.equal(runGit(['config', '--local', 'user.name'], tempRepo), 'yapus test\n');
  assert.equal(runGit(['config', '--local', 'user.email'], tempRepo), 'test@example.invalid\n');
});

test('keeps the caller\'s global excludes from hiding a file in the repository', (t) => {
  const tempRepo = makeTempRepo(t);
  const home = makeTempDir(t);
  const excludes = join(home, 'excludes');
  const globalConfig = join(home, '.gitconfig');

  writeFileSync(join(tempRepo, 'a.md'), '');
  writeFileSync(excludes, 'a.md\n');
  writeFileSync(globalConfig, `[core]\n\texcludesFile = ${ excludes }\n`);

  const listing = execFileSync('git', ['ls-files', '--others', '--exclude-standard'], {
    cwd: tempRepo,
    encoding: 'utf8',
    env: { ...getCallerGitEnv(process.env), GIT_CONFIG_GLOBAL: globalConfig },
    timeout: SUBPROCESS_TIMEOUT_MS,
  });

  assert.equal(listing, 'a.md\n');
});

test('copies the git directory that init and the identity config leave, byte for byte', (t) => {
  const tempRepo = makeTempRepo(t);
  const freshRepo = makeTempDir(t);

  runGit(['init', '--quiet'], freshRepo);
  runGit(['config', 'user.name', 'yapus test'], freshRepo);
  runGit(['config', 'user.email', 'test@example.invalid'], freshRepo);
  runGit(['config', 'core.excludesFile', '/dev/null'], freshRepo);

  assert.deepEqual(readGitDirectory(tempRepo), readGitDirectory(freshRepo));
});

test('copies the git directory that init and another config list leave, byte for byte', (t) => {
  const copiedRepo = makeTempDir(t);
  const freshRepo = makeTempDir(t);

  initRepo(copiedRepo, [['user.name', 'Lab'], ['user.email', 'test@example.invalid']]);
  runGit(['init', '--quiet'], freshRepo);
  runGit(['config', 'user.name', 'Lab'], freshRepo);
  runGit(['config', 'user.email', 'test@example.invalid'], freshRepo);

  assert.deepEqual(readGitDirectory(copiedRepo), readGitDirectory(freshRepo));
});

test('leaves no path under the system temp directory in a copied git directory', (t) => {
  const tempRepo = makeTempRepo(t);
  const copiedRepo = makeTempDir(t);

  initRepo(copiedRepo, [['user.name', 'Lab'], ['user.email', 'test@example.invalid']]);

  assert.deepEqual(
    [...listPathHolders(tempRepo), ...listPathHolders(copiedRepo)],
    [],
  );
});

test('writes each file with its text, making its directories', (t) => {
  const root = makeTempFiles(t, [
    { path: 'a.md', text: 'a\n' },
    { path: 'b/c/d.md', text: '' },
  ]);

  assert.deepEqual(
    listAllFiles(root).sort().map((path) => [path, readFileSync(join(root, path), 'utf8')]),
    [['a.md', 'a\n'], ['b/c/d.md', '']],
  );
});

test('makes an empty git repository for no files', (t) => {
  const root = makeTempFiles(t, []);

  assert.deepEqual(listAllFiles(root), []);
});

// Every entry under root's .git with its mode, and every file with its bytes.
function readGitDirectory(root: string): GitDirectory {
  const gitDirectory = join(root, GIT_DIRECTORY);
  const paths = readdirSync(gitDirectory, { recursive: true, encoding: 'utf8' }).sort();
  const modes = paths.map((path) => [path, lstatSync(join(gitDirectory, path)).mode] as const);
  const files = paths
    .filter((path) => lstatSync(join(gitDirectory, path)).isFile())
    .map((path) => [path, readFileSync(join(gitDirectory, path))] as const);

  return { modes, files };
}

// The files under root's .git that hold the system temp directory's path, as
// given or with its links resolved.
function listPathHolders(root: string): string[] {
  const tempPaths = [tmpdir(), realpathSync(tmpdir())];

  return readGitDirectory(root).files
    .filter(([, bytes]) => tempPaths.some((tempPath) => bytes.includes(tempPath)))
    .map(([path]) => path);
}
