import assert from 'node:assert/strict';
import { mkdirSync, realpathSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import {
  getWorkRoot,
} from '../../../../../../hooks/claude/delegator/afk/prompt/get-work-root.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';
import { makeTempRepo } from '../../../../../helpers/make-temp-repo.ts';
import { runGit } from '../../../../../helpers/run-git.ts';

// A main checkout with one commit and two linked worktrees of it, on the
// branches one and two, each in a temporary directory apart from it.
interface Repository {
  readonly main: string;
  readonly one: string;
  readonly two: string;
}

test('gives the linked worktree for a cwd in a subdirectory of it from the main checkout', (t) => {
  const { main, one } = makeRepository(t);

  assert.equal(getWorkRoot(makeDirectory(one, 'src', 'app'), main, process.env), one);
});

test('gives the real top-level of the worktree for a cwd reached through a link in it', (t) => {
  const { main, one } = makeRepository(t);
  const links = makeDirectory(one, 'links', 'a');

  symlinkSync(makeDirectory(one, 'packages', 'pkg'), join(links, 'pkg'));

  assert.equal(getWorkRoot(join(links, 'pkg'), main, process.env), realpathSync(one));
});

test('gives a linked worktree that lies inside the main checkout for a cwd in it', (t) => {
  const { main } = makeRepository(t);
  const nested = join(main, '.claude', 'worktrees', 'overhead');

  runGit(['worktree', 'add', '--quiet', '-b', 'overhead', nested], main);

  assert.equal(getWorkRoot(nested, main, process.env), nested);
});

test('gives the other work tree for a cwd in it from a linked worktree', (t) => {
  const { main, one, two } = makeRepository(t);

  assert.deepEqual(
    [
      getWorkRoot(makeDirectory(two, 'src'), one, process.env),
      getWorkRoot(makeDirectory(main, 'docs'), one, process.env),
    ],
    [two, main],
  );
});

test('keeps the project root\'s subdirectory in the other work tree when it exists there', (t) => {
  const { main, one, two } = makeRepository(t);
  const app = makeDirectory(main, 'packages', 'app');

  makeDirectory(one, 'packages', 'app');

  assert.deepEqual(
    [
      getWorkRoot(makeDirectory(one, 'src'), app, process.env),
      getWorkRoot(two, app, process.env),
    ],
    [join(one, 'packages', 'app'), two],
  );
});

test('gives the other work tree\'s top when its matching directory is another repository', (t) => {
  const { main, one } = makeRepository(t);
  const app = makeDirectory(main, 'packages', 'app');

  runGit(['init', '--quiet', makeDirectory(one, 'packages', 'app')], one);

  assert.equal(getWorkRoot(one, app, process.env), one);
});

test('gives the project root for no cwd and for a cwd in its own work tree', (t) => {
  const { main } = makeRepository(t);
  const app = makeDirectory(main, 'app');

  assert.deepEqual(
    [
      getWorkRoot(undefined, main, process.env),
      getWorkRoot(main, main, process.env),
      getWorkRoot(makeDirectory(main, 'src'), main, process.env),
      getWorkRoot(main, app, process.env),
      getWorkRoot(makeDirectory(main, 'src', 'lib'), app, process.env),
    ],
    [main, main, main, app, app],
  );
});

test('gives the project root for a cwd in another repository or in no work tree', (t) => {
  const { main } = makeRepository(t);
  const other = makeTempRepo(t);

  runGit(['commit', '--quiet', '--allow-empty', '--message', 'other'], other);

  assert.deepEqual(
    [
      getWorkRoot(other, main, process.env),
      getWorkRoot(makeTempDir(t), main, process.env),
      getWorkRoot(join(main, '.git'), main, process.env),
    ],
    [main, main, main],
  );
});

test('gives the project root for a relative cwd and one that does not exist', (t) => {
  const { main, one } = makeRepository(t);

  assert.deepEqual(
    [
      getWorkRoot('src', main, process.env),
      getWorkRoot(join(one, 'gone'), main, process.env),
    ],
    [main, main],
  );
});

function makeRepository(t: TestContext): Repository {
  const main = makeTempRepo(t);
  const one = join(makeTempDir(t), 'one');
  const two = join(makeTempDir(t), 'two');

  runGit(['commit', '--quiet', '--allow-empty', '--message', 'start'], main);
  runGit(['worktree', 'add', '--quiet', '-b', 'one', one], main);
  runGit(['worktree', 'add', '--quiet', '-b', 'two', two], main);

  return { main, one, two };
}

// The directory at the parts under root, made with its parents.
function makeDirectory(root: string, ...parts: readonly string[]): string {
  const directory = join(root, ...parts);

  mkdirSync(directory, { recursive: true });

  return directory;
}
