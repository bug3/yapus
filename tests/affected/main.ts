import { spawnSync } from 'node:child_process';
import { lstatSync, readlinkSync } from 'node:fs';
import { join } from 'node:path';
import { readUtf8 } from '../helpers/read-utf8.ts';
import { getCallerGitEnv } from '../helpers/run-git.ts';
import { parseChanges } from './parse-changes.ts';
import type { TreeFile } from './reach/read-reach.ts';
import { readReach } from './reach/read-reach.ts';
import type { FallBack, Selection } from './select-tests.ts';
import { selectTests } from './select-tests.ts';

interface Input {
  base: string | undefined;
  env: NodeJS.ProcessEnv;
}

const PROGRAM = 'test:affected';
const ROOT = join(import.meta.dirname, '..', '..');
const DEFAULT_BRANCH_REF = 'refs/remotes/origin/HEAD';
const GIT_TIMEOUT_MS = 10000;
const RUN_TIMEOUT_MS = 900000;
// The whole tree's listing and diff fit; git's output past it fails the run.
const GIT_MAX_BUFFER = 64 * 1024 * 1024;
const USAGE = `${ PROGRAM }: takes no argument or --base <commit>; `
  + 'run it as npm run test:affected [-- --base <commit>]';

function main(): void {
  const input = readInput();

  if (input === undefined) {
    fail(USAGE);

    return;
  }

  const named = input.base ?? findMergeBase(input.env);

  if (named === undefined) {
    fail(`${ PROGRAM }: cannot read the merge base with ${ DEFAULT_BRANCH_REF }; `
      + 'pass --base <commit>');

    return;
  }

  // One commit, so that a range cannot stand in for the base and leave the
  // uncommitted changes out of the diff.
  const base = readGit(['rev-parse', '--verify', '--quiet', `${ named }^{commit}`], input.env)
    ?.trim();

  if (base === undefined) {
    fail(`${ PROGRAM }: ${ named } names no commit; pass --base <commit>`);

    return;
  }

  const nameStatus = readGit(['diff', '--name-status', '-z', '-M', base, '--'], input.env);
  const tracked = readGit(['ls-files', '-z', '--cached'], input.env);
  const untracked = readGit(['ls-files', '-z', '--others', '--exclude-standard'], input.env);

  if (nameStatus === undefined || tracked === undefined || untracked === undefined) {
    fail(`${ PROGRAM }: git cannot list the changes since ${ base }; `
      + 'check that it names a commit and that git runs in the repository');

    return;
  }

  const paths = [tracked, untracked].flatMap((listing) => listing.split('\0'))
    .filter((path) => path !== '');
  const reach = readReach(paths, readTreeFile);
  const selection = selectTests(reach, parseChanges(nameStatus, untracked));

  process.stderr.write(`${ describe(selection, reach.tests.length) }\n`);

  // node --test with no file runs its default patterns, which is no
  // selection; and a run of nothing is never a pass.
  if (selection.tests.length === 0) {
    fail(`${ PROGRAM }: the tree holds no test file under tests/; run npm test`);

    return;
  }

  process.exitCode = runTests(selection.tests);
}

function readInput(): Input | undefined {
  const args = process.argv.slice(2);
  const [flag, base] = args;

  if (args.length === 0) {
    return { base: undefined, env: process.env };
  }

  // A base that starts with '-' would reach git as an option.
  return args.length === 2 && flag === '--base' && base !== undefined && /^[^-]/u.test(base)
    ? { base, env: process.env }
    : undefined;
}

function findMergeBase(env: NodeJS.ProcessEnv): string | undefined {
  const branch = readGit(['symbolic-ref', '--quiet', DEFAULT_BRANCH_REF], env)?.trim();

  return branch === undefined ? undefined : readGit(['merge-base', 'HEAD', branch], env)?.trim();
}

function readGit(args: readonly string[], env: NodeJS.ProcessEnv): string | undefined {
  const run = spawnSync('git', args, {
    cwd: ROOT,
    encoding: 'utf8',
    env: getCallerGitEnv(env),
    maxBuffer: GIT_MAX_BUFFER,
    timeout: GIT_TIMEOUT_MS,
  });

  return run.status === 0 ? run.stdout : undefined;
}

function readTreeFile(path: string): TreeFile {
  const fullPath = join(ROOT, path);
  const stats = lstatSync(fullPath, { throwIfNoEntry: false });

  if (stats?.isSymbolicLink() === true) {
    return { kind: 'link', target: readlinkSync(fullPath) };
  }

  const text = stats?.isFile() === true ? readUtf8(fullPath) : undefined;

  return text === undefined ? { kind: 'other' } : { kind: 'text', text };
}

function describe(selection: Selection, total: number): string {
  const count = `${ PROGRAM }: ${ String(selection.tests.length) } of `
    + `${ String(total) } test files selected`;

  if (selection.kind === 'some') {
    return count;
  }

  const [first, ...rest] = selection.fallBacks;
  const why = first === undefined ? '' : describeFallBack(first);
  const more = rest.length === 0 ? '' : ` (and ${ String(rest.length) } more)`;

  return `${ count }, every test file runs since ${ why }${ more }`;
}

function describeFallBack(fallBack: FallBack): string {
  if (fallBack.reason === 'empty') {
    return 'the selection would hold no test file';
  }

  const { reason, change } = fallBack;

  switch (reason) {
    case 'unreached':
      return `no test reaches ${ change.path }`;
    case 'kind':
      return `${ change.path } is of a kind the graph does not follow`;
    case 'deleted-or-renamed':
      return change.kind === 'renamed'
        ? `${ change.previous } is renamed to ${ change.path }`
        : `${ change.path } is deleted`;
    case 'absent-today':
      return `${ change.path } is not in the tree`;
  }
}

// The exit code of the selected test files' run: 0 when they pass, 2 when a
// test fails or the run does not end in time.
function runTests(tests: readonly string[]): number {
  const run = spawnSync('npm', ['run', 'test:files', '--', ...tests], {
    cwd: ROOT,
    stdio: 'inherit',
    timeout: RUN_TIMEOUT_MS,
  });

  return run.status === 0 ? 0 : 2;
}

function fail(message: string): void {
  process.stderr.write(`${ message }\n`);
  process.exitCode = 2;
}

try {
  main();
} catch (error) {
  fail(`${ PROGRAM }: ${ String(error) }; fix tests/affected or run npm test`);
}
