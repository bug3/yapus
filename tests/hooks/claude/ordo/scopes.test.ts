import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { isRecord } from '../../../../hooks/shared/is-record.ts';
import { makeListingHome } from '../../../helpers/exclusion/make-listing-home.ts';
import { makeTempDir } from '../../../helpers/make-temp-dir.ts';
import { runGit } from '../../../helpers/run-git.ts';

const RUN = join(import.meta.dirname, '..', '..', '..', '..', 'hooks', 'run.sh');
const SUBPROCESS_TIMEOUT_MS = 20000;
// Sorts before any temporary directory, so a list that ends with it is unsorted.
const INVALID_ORDER_ROOT = '/a/one';
const RULE = 'Commit subject: type(scope): verb ..., at most 72 characters in all; keep it to 9 '
  + 'words after the colon. Types: chore, docs, feat, fix, refactor, revert, test. Verbs: accept, '
  + 'add, be, cover, drop, exempt, find, fold, ignore, isolate, judge, keep, list, move, narrow, '
  + 'read, register, remove, rename, run, split, stop, update, write.';
const NEW_SCOPE = 'a new scope enters .claude/yapus/ordo/scopes.json in the commit that first '
  + 'uses it.';

test('shows the subject rule with the scopes of the project catalog as one line', (t) => {
  const project = makeProject(t, '["api", "cli", "docs"]');
  const { status, stdout } = runScopes(t, project);

  assert.equal(status, 0);
  assert.equal(
    getContext(stdout),
    `${ RULE } Scopes: api, cli, docs; ${ NEW_SCOPE }`,
  );
});

test('stays silent without a scope catalog while the hooks are not installed', (t) => {
  const { status, stdout } = runScopes(t, makeTempDir(t));

  assert.deepEqual([status, stdout], [0, '']);
});

test('stays silent without a scope catalog when HOME is unset', (t) => {
  const { status, stdout } = runScopes(t, makeTempDir(t), { home: '' });

  assert.deepEqual([status, stdout], [0, '']);
});

test('shows the rule with any scope once the hooks are installed', (t) => {
  const { status, stdout } = runScopes(t, makeTempDir(t), { home: makeInstalledHome(t) });

  assert.equal(status, 0);
  assert.equal(getContext(stdout), `${ RULE } Scopes: any lowercase word.`);
});

test('shows the scopes that yapus keeps beside its hooks', (t) => {
  const project = makeTempDir(t);
  const catalogs = join(project, 'hooks', 'shared', 'catalogs');

  mkdirSync(catalogs, { recursive: true });
  writeFileSync(join(catalogs, 'scopes.json'), '["agents", "bash"]');

  assert.equal(
    getContext(runScopes(t, project).stdout),
    `${ RULE } Scopes: agents, bash; a new scope enters hooks/shared/catalogs/scopes.json in the `
      + 'commit that first uses it.',
  );
});

test('shows the violation when the catalog is not sorted', (t) => {
  const project = makeProject(t, '["docs", "api"]');
  const { status, stdout } = runScopes(t, project);
  const path = join(project, '.claude', 'yapus', 'ordo', 'scopes.json');

  assert.equal(status, 0);
  assert.equal(
    getContext(stdout),
    `${ path } is not a sorted array of distinct lowercase words; blocked until the catalog is fixed`,
  );
});

test('stays silent when CLAUDE_PROJECT_DIR is unset', (t) => {
  const project = makeProject(t, '["api"]');
  const { status, stdout } = runScopes(t, undefined, { cwd: project });

  assert.deepEqual([status, stdout], [0, '']);
});

test('shows only the ordo catalog when the project also holds another', (t) => {
  const project = makeProject(t, '["api"]');
  const catalogs = join(project, 'hooks', 'shared', 'catalogs');

  mkdirSync(catalogs, { recursive: true });
  writeFileSync(join(catalogs, 'scopes.json'), '["agents", "bash"]');

  const { status, stdout } = runScopes(t, project);

  assert.equal(status, 0);
  assert.equal(
    getContext(stdout),
    `${ RULE } Scopes: api; ${ NEW_SCOPE }`,
  );
});

test('stays silent in a project on the exclusion list', (t) => {
  const project = makeProject(t, '["api"]');

  runGit(['init', '--quiet'], project);

  const home = makeListingHome(t, [realpathSync(project)]);
  const { status, stdout } = runScopes(t, project, { home });

  assert.deepEqual([status, stdout], [0, '']);
});

test('shows the scopes in a project off the exclusion list', (t) => {
  const project = makeProject(t, '["api"]');

  runGit(['init', '--quiet'], project);

  const home = makeListingHome(t, ['/nowhere/other']);
  const { status, stdout } = runScopes(t, project, { home });

  assert.equal(status, 0);
  assert.equal(
    getContext(stdout),
    `${ RULE } Scopes: api; ${ NEW_SCOPE }`,
  );
});

test('shows the scopes when the exclusion list is invalid', (t) => {
  const project = makeProject(t, '["api"]');

  runGit(['init', '--quiet'], project);

  const home = makeListingHome(t, [realpathSync(project), INVALID_ORDER_ROOT]);
  const { status, stdout } = runScopes(t, project, { home });

  assert.equal(status, 0);
  assert.equal(
    getContext(stdout),
    `${ RULE } Scopes: api; ${ NEW_SCOPE }`,
  );
});

// A home with the stamp that /ordo:machine leaves.
function makeInstalledHome(t: TestContext): string {
  const home = makeTempDir(t);

  mkdirSync(join(home, '.yapus', 'ordo'), { recursive: true });
  writeFileSync(join(home, '.yapus', 'ordo', 'version'), '0.0.0\n');

  return home;
}

// A project with the scope catalog at the place ordo reads.
function makeProject(t: TestContext, catalogText: string): string {
  const project = makeTempDir(t);
  const directory = join(project, '.claude', 'yapus', 'ordo');

  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, 'scopes.json'), catalogText);

  return project;
}

// Runs the program through run.sh as the harness would, with the project
// directory in the environment, the given working directory and a home of
// the test's own.
function runScopes(
  t: TestContext,
  project: string | undefined,
  { cwd = process.cwd(), home = makeTempDir(t) }: { cwd?: string; home?: string } = {},
): { status: number | null; stdout: string } {
  const sessionEnv = {
    ...Object.fromEntries(
      Object.entries(process.env).filter(([name]) => name !== 'CLAUDE_PROJECT_DIR'),
    ),
    HOME: home,
  };
  const commandRun = spawnSync('bash', [RUN, 'claude/ordo/scopes'], {
    cwd,
    encoding: 'utf8',
    env: project === undefined ? sessionEnv : { ...sessionEnv, CLAUDE_PROJECT_DIR: project },
    timeout: SUBPROCESS_TIMEOUT_MS,
  });

  return { status: commandRun.status, stdout: commandRun.stdout };
}

// The additionalContext of the SessionStart output, which must be one JSON line.
function getContext(stdout: string): string {
  const output: unknown = JSON.parse(stdout);

  assert.ok(isRecord(output) && isRecord(output.hookSpecificOutput));
  assert.equal(stdout, `${ JSON.stringify(output) }\n`);

  const context = output.hookSpecificOutput.additionalContext;

  assert.equal(typeof context, 'string');

  return String(context);
}
