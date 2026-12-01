import assert from 'node:assert/strict';
import { utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import {
  getTreeStamp,
} from '../../../../../../hooks/claude/delegator/afk/state/get-tree-stamp.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';
import { makeTempFiles } from '../../../../../helpers/make-temp-repo.ts';
import { runGit } from '../../../../../helpers/run-git.ts';

const FILES = [
  { path: 'a.md', text: 'a\n' },
  { path: 'src/b.ts', text: 'b\n' },
];
const TREE_ID = /^[0-9a-f]{40}$/u;
// A whole second, so the index entry's time and the index file's time agree
// as git reads them.
const PAST = new Date('2026-01-01T00:00:00.000Z');

test('gives a tree id, the same again for an unchanged tree', (t) => {
  const root = makeTempFiles(t, FILES);
  const first = getTreeStamp(root);

  assert.deepEqual([TREE_ID.test(first), getTreeStamp(root)], [true, first]);
});

test('gives equal stamps for equal trees, committed or untracked', (t) => {
  const committed = makeTempFiles(t, FILES);
  const untracked = makeTempFiles(t, FILES);

  runGit(['add', '--all'], committed);
  runGit(['commit', '--quiet', '--message', 'files'], committed);

  assert.equal(getTreeStamp(committed), getTreeStamp(untracked));
});

test('differs after an untracked file changes', (t) => {
  const root = makeTempFiles(t, FILES);
  const before = getTreeStamp(root);

  writeFileSync(join(root, 'src/b.ts'), 'b changed\n');

  assert.notEqual(getTreeStamp(root), before);
});

test('differs after a staged file changes in the working tree', (t) => {
  const root = makeTempFiles(t, FILES);

  runGit(['add', '--all'], root);

  const before = getTreeStamp(root);

  writeFileSync(join(root, 'a.md'), 'a changed\n');

  assert.notEqual(getTreeStamp(root), before);
});

test('stays equal after an ignored file changes', (t) => {
  const root = makeTempFiles(t, [...FILES, { path: '.gitignore', text: '*.log\n' }]);
  const before = getTreeStamp(root);

  writeFileSync(join(root, 'build.log'), 'ignored\n');

  assert.equal(getTreeStamp(root), before);
});

test('differs after a tracked file an ignore rule matches changes', (t) => {
  const root = makeTempFiles(t, [...FILES, { path: '.gitignore', text: '*.lock\n' }]);

  writeFileSync(join(root, 'deps.lock'), 'one\n');
  runGit(['add', '--force', 'deps.lock'], root);

  const before = getTreeStamp(root);

  writeFileSync(join(root, 'deps.lock'), 'two\n');

  assert.notEqual(getTreeStamp(root), before);
});

test('stays equal after a file changes that an excludes file given with -c ignores', (t) => {
  const root = makeTempFiles(t, FILES);
  const excludes = join(makeTempDir(t), 'excludes');

  writeFileSync(excludes, 'secret.env\n');
  setEnv(t, {
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: 'core.excludesFile',
    GIT_CONFIG_VALUE_0: excludes,
  });

  const before = getTreeStamp(root);

  writeFileSync(join(root, 'secret.env'), 'TOKEN=1\n');

  assert.equal(getTreeStamp(root), before);
});

test('holds a file rewritten at the same size in the second the index was written', (t) => {
  const root = makeTempFiles(t, FILES);
  const file = join(root, 'a.md');
  const index = join(root, '.git', 'index');

  // ctime cannot be set back, so git is told not to compare it.
  runGit(['config', 'core.trustctime', 'false'], root);
  utimesSync(file, PAST, PAST);
  runGit(['add', 'a.md'], root);
  utimesSync(index, PAST, PAST);
  writeFileSync(file, 'z\n');
  utimesSync(file, PAST, PAST);

  assert.equal(
    runGit(['rev-parse', `${ getTreeStamp(root) }:a.md`], root),
    runGit(['hash-object', 'a.md'], root),
  );
});

test('leaves the repository\'s index as it is', (t) => {
  const root = makeTempFiles(t, FILES);

  runGit(['add', 'a.md'], root);
  getTreeStamp(root);

  assert.equal(runGit(['ls-files'], root), 'a.md\n');
});

test('throws outside a git work tree', (t) => {
  assert.throws(() => getTreeStamp(makeTempDir(t)), /git rev-parse --git-path index/u);
});

// Sets each variable in process.env for the test and gives back the values it
// replaced when the test ends.
function setEnv(t: TestContext, values: Readonly<Record<string, string>>): void {
  const saved = { ...process.env };

  t.after(() => {
    for (const name of Object.keys(values)) {
      const value = saved[name];

      if (value === undefined) {
        Reflect.deleteProperty(process.env, name);
      } else {
        process.env[name] = value;
      }
    }
  });
  Object.assign(process.env, values);
}
