import assert from 'node:assert/strict';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';
import { type TestContext, test } from 'node:test';
import {
  type ChangeOnBase,
  countCodeLines,
  countCodeLinesFromBase,
} from '../../../../../../hooks/claude/delegator/hunt/count/count-code-lines.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';
import { makeTempRepo } from '../../../../../helpers/make-temp-repo.ts';
import { runGit } from '../../../../../helpers/run-git.ts';

const BRANCH = 'feature';

// A file's path relative to the root, and its text.
type TestFile = readonly [string, string | Buffer];

// The text of a file of n lines.
function makeLines(n: number): string {
  return 'line\n'.repeat(n);
}

// Writes each file and commits all of them.
function commitFiles(root: string, files: readonly TestFile[]): void {
  for (const [path, text] of files) {
    mkdirSync(join(root, dirname(path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }

  runGit(['add', '--all'], root);
  runGit(['commit', '--quiet', '--allow-empty', '--message', 'change'], root);
}

// A repository whose main holds the files, with the branch feature checked
// out at the same commit.
function makeRepository(t: TestContext, files: readonly TestFile[]): string {
  const root = makeTempRepo(t);

  runGit(['symbolic-ref', 'HEAD', 'refs/heads/main'], root);
  commitFiles(root, files);
  runGit(['checkout', '--quiet', '-b', BRANCH], root);

  return root;
}

function getHead(root: string, name: string): string {
  return runGit(['rev-parse', name], root).trim();
}

// The range from main's head to the branch's head.
function getRange(root: string): string {
  return `${ getHead(root, 'main') }..${ getHead(root, BRANCH) }`;
}

test('counts the added and deleted lines from the merge base with main to the tip', (t) => {
  const root = makeRepository(t, [['src/a.ts', makeLines(10)]]);
  const base = getHead(root, 'main');

  commitFiles(root, [['src/a.ts', makeLines(4)], ['src/b.ts', makeLines(5)]]);
  runGit(['checkout', '--quiet', 'main'], root);
  commitFiles(root, [['src/c.ts', makeLines(50)]]);

  assert.deepEqual(countCodeLines(root, BRANCH, process.env), {
    kind: 'count',
    range: `${ base }..${ getHead(root, BRANCH) }`,
    lines: 6 + 5,
  });
});

test('leaves out binary files, tests, markdown, JSON, lockfiles and .yapus', (t) => {
  const root = makeRepository(t, []);

  commitFiles(root, [
    ['tests/a.ts', makeLines(1)],
    ['src/test/b.ts', makeLines(1)],
    ['c.test.ts', makeLines(1)],
    ['README.md', makeLines(1)],
    ['package.json', makeLines(1)],
    ['.yapus/plans/d.ts', makeLines(1)],
    ['web/__tests__/e.js', makeLines(1)],
    ['spec/f.rb', makeLines(1)],
    ['g.spec.js', makeLines(1)],
    ['h_test.go', makeLines(1)],
    ['lib/test_i.py', makeLines(1)],
    ['web/__snapshots__/m.snap', makeLines(1)],
    ['pkg/testdata/n.go', makeLines(1)],
    ['yarn.lock', makeLines(1)],
    ['app/pnpm-lock.yaml', makeLines(1)],
    ['go.sum', makeLines(1)],
    ['image.bin', Buffer.from([0, 1, 2, 0, 255])],
    ['src/contest/j.ts', makeLines(2)],
    ['src/testing.ts', makeLines(3)],
    ['docs/.yapus/k.ts', makeLines(4)],
    ['test_l.ts', makeLines(5)],
    ['src/fixtures/o.ts', makeLines(6)],
  ]);

  assert.deepEqual(
    countCodeLines(root, BRANCH, process.env),
    { kind: 'count', range: getRange(root), lines: 2 + 3 + 4 + 5 + 6 },
  );
});

test('counts a renamed file by its changed lines under its new path', (t) => {
  const root = makeRepository(t, [['src/a.ts', makeLines(40)], ['src/b.ts', makeLines(40)]]);

  rmSync(join(root, 'src'), { recursive: true });
  commitFiles(root, [
    ['lib/a.ts', `${ makeLines(40) }added\n`],
    ['tests/b.ts', `${ makeLines(40) }added\n`],
  ]);

  assert.deepEqual(
    countCodeLines(root, BRANCH, process.env),
    { kind: 'count', range: getRange(root), lines: 1 },
  );
});

test('takes master when the repository has no main', (t) => {
  const root = makeTempRepo(t);

  runGit(['symbolic-ref', 'HEAD', 'refs/heads/master'], root);
  commitFiles(root, []);
  runGit(['checkout', '--quiet', '-b', BRANCH], root);
  commitFiles(root, [['a.ts', makeLines(7)]]);

  assert.deepEqual(countCodeLines(root, BRANCH, process.env), {
    kind: 'count',
    range: `${ getHead(root, 'master') }..${ getHead(root, BRANCH) }`,
    lines: 7,
  });
});

// The repository's own init.defaultBranch, develop, ahead of main.
test('counts from the default branch the change was cut from when two exist', (t) => {
  const root = makeRepository(t, []);

  runGit(['config', 'init.defaultBranch', 'develop'], root);
  runGit(['checkout', '--quiet', '-b', 'develop', 'main'], root);
  commitFiles(root, [['a.ts', makeLines(20)]]);
  runGit(['checkout', '--quiet', '-B', BRANCH, 'develop'], root);
  commitFiles(root, [['b.ts', makeLines(7)]]);

  assert.deepEqual(countCodeLines(root, BRANCH, process.env), {
    kind: 'count',
    range: `${ getHead(root, 'develop') }..${ getHead(root, BRANCH) }`,
    lines: 7,
  });
});

test('counts from a remote HEAD that is ahead of a stale local main', (t) => {
  const root = makeRepository(t, []);

  commitFiles(root, [['a.ts', makeLines(20)]]);
  runGit(['update-ref', 'refs/remotes/origin/main', BRANCH], root);
  runGit(['symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main'], root);
  commitFiles(root, [['b.ts', makeLines(7)]]);

  assert.deepEqual(countCodeLines(root, BRANCH, process.env), {
    kind: 'count',
    range: `${ getHead(root, 'origin/main') }..${ getHead(root, BRANCH) }`,
    lines: 7,
  });
});

// The plan landed straight on main, with origin's HEAD left where the change
// started.
test('counts from a remote HEAD that is behind a local main at the tip', (t) => {
  const root = makeRepository(t, []);
  const base = getHead(root, 'main');

  runGit(['update-ref', 'refs/remotes/origin/main', 'main'], root);
  runGit(['symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main'], root);
  commitFiles(root, [['a.ts', makeLines(9)]]);
  runGit(['update-ref', 'refs/heads/main', BRANCH], root);

  assert.deepEqual(countCodeLines(root, BRANCH, process.env), {
    kind: 'count',
    range: `${ base }..${ getHead(root, BRANCH) }`,
    lines: 9,
  });
});

// origin's HEAD names main, so main is listed once.
test('fails naming each default ref when every one already holds the tip', (t) => {
  const root = makeRepository(t, []);

  commitFiles(root, [['a.ts', makeLines(9)]]);
  runGit(['update-ref', 'refs/heads/main', BRANCH], root);
  runGit(['update-ref', 'refs/remotes/origin/main', BRANCH], root);
  runGit(['symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main'], root);

  assert.deepEqual(countCodeLines(root, BRANCH, process.env), {
    kind: 'failure',
    detail: `${ BRANCH } is already on refs/heads/main, refs/remotes/origin/HEAD in ${ root }; `
      + 'run the count with the landing branch\'s tip before it lands',
  });
});

test('fails naming only the default ref that holds the tip beside an unrelated one', (t) => {
  const root = makeRepository(t, []);

  commitFiles(root, [['a.ts', makeLines(9)]]);
  runGit(['update-ref', 'refs/heads/main', BRANCH], root);
  runGit(['checkout', '--quiet', '--orphan', 'master'], root);
  commitFiles(root, [['b.ts', makeLines(1)]]);

  assert.deepEqual(countCodeLines(root, BRANCH, process.env), {
    kind: 'failure',
    detail: `${ BRANCH } is already on refs/heads/main in ${ root }; run the count with the `
      + 'landing branch\'s tip before it lands',
  });
});

test('fails on a tip that shares no history with a default branch', (t) => {
  const root = makeRepository(t, []);

  runGit(['checkout', '--quiet', '--orphan', 'alone'], root);
  commitFiles(root, [['a.ts', makeLines(1)]]);

  const tipId = getHead(root, 'alone');

  assert.deepEqual(countCodeLines(root, 'alone', process.env), {
    kind: 'failure',
    detail: `${ tipId } shares no history with a default branch in ${ root }; run the count `
      + 'with the tip of a branch cut from a default branch',
  });
});

test('fails on a tip that names no commit', (t) => {
  const root = makeRepository(t, []);

  assert.deepEqual(countCodeLines(root, 'nothing', process.env), {
    kind: 'failure',
    detail: `nothing names no commit in ${ root }; run the count with the landing branch's tip`,
  });
});

// The sub-plan's branch later is built on feature, which main does not hold.
test('counts from the branch a sub-plan was built on', (t) => {
  const root = makeRepository(t, []);

  commitFiles(root, [['a.ts', makeLines(20)]]);
  runGit(['checkout', '--quiet', '-b', 'later'], root);
  commitFiles(root, [['b.ts', makeLines(7)]]);

  assert.deepEqual(countCodeLinesFromBase(root, { tip: 'later', base: BRANCH }, process.env), {
    kind: 'count',
    range: `${ getHead(root, BRANCH) }..${ getHead(root, 'later') }`,
    lines: 7,
  });
});

test('fails on a base that names no commit', (t) => {
  const root = makeRepository(t, []);

  commitFiles(root, [['a.ts', makeLines(3)]]);

  assert.deepEqual(countCodeLinesFromBase(root, { tip: BRANCH, base: 'nothing' }, process.env), {
    kind: 'failure',
    detail: `nothing names no commit in ${ root }; run the count with a base that git branch `
      + 'lists',
  });
});

// The next step of a based count's failure, which must not be the call just
// made, a base given after the tip.
function getNextStep(root: string, change: ChangeOnBase): string {
  const count = countCodeLinesFromBase(root, change, process.env);

  assert.ok(count.kind === 'failure');

  return count.detail.slice(count.detail.indexOf('; ') + 2);
}

// later is built on feature and merges a commit of main that feature lacks;
// alone shares no history with either.
test('gives a next step other than the failed call', (t) => {
  const root = makeRepository(t, []);
  const failedCall = /with the branch the change was built on after the tip/u;

  commitFiles(root, [['a.ts', makeLines(3)]]);
  runGit(['checkout', '--quiet', '-b', 'later'], root);
  commitFiles(root, [['b.ts', makeLines(7)]]);
  runGit(['checkout', '--quiet', 'main'], root);
  commitFiles(root, [['c.ts', makeLines(5)]]);
  runGit(['checkout', '--quiet', 'later'], root);
  runGit(['merge', '--quiet', '--no-edit', 'main'], root);
  runGit(['checkout', '--quiet', '--orphan', 'alone'], root);
  commitFiles(root, [['d.ts', makeLines(1)]]);

  assert.doesNotMatch(getNextStep(root, { tip: BRANCH, base: 'nothing' }), failedCall);
  assert.doesNotMatch(getNextStep(root, { tip: BRANCH, base: 'alone' }), failedCall);
  assert.doesNotMatch(getNextStep(root, { tip: BRANCH, base: 'later' }), failedCall);
  assert.doesNotMatch(getNextStep(root, { tip: 'later', base: BRANCH }), failedCall);
});

test('fails on a tip the base already holds', (t) => {
  const root = makeRepository(t, []);

  commitFiles(root, [['a.ts', makeLines(3)]]);

  assert.deepEqual(countCodeLinesFromBase(root, { tip: 'main', base: BRANCH }, process.env), {
    kind: 'failure',
    detail: `main is already on ${ BRANCH } in ${ root }; run the count with a tip that `
      + `${ BRANCH } does not hold, the change's own branch`,
  });
});

test('fails on a base that shares no history with the tip', (t) => {
  const root = makeRepository(t, []);

  runGit(['checkout', '--quiet', '--orphan', 'alone'], root);
  commitFiles(root, [['a.ts', makeLines(1)]]);

  assert.deepEqual(countCodeLinesFromBase(root, { tip: BRANCH, base: 'alone' }, process.env), {
    kind: 'failure',
    detail: `${ BRANCH } shares no history with alone in ${ root }; run the count with no `
      + 'base, since the change was not built on alone',
  });
});

// later is built on feature, then merges a commit of main that feature lacks.
test('fails a based count on a tip that merged the default branch', (t) => {
  const root = makeRepository(t, []);

  commitFiles(root, [['a.ts', makeLines(20)]]);
  runGit(['checkout', '--quiet', '-b', 'later'], root);
  commitFiles(root, [['b.ts', makeLines(7)]]);
  runGit(['checkout', '--quiet', 'main'], root);
  commitFiles(root, [['c.ts', makeLines(50)]]);
  runGit(['checkout', '--quiet', 'later'], root);
  runGit(['merge', '--quiet', '--no-edit', 'main'], root);

  assert.deepEqual(countCodeLinesFromBase(root, { tip: 'later', base: BRANCH }, process.env), {
    kind: 'failure',
    detail: `later holds commits of refs/heads/main that ${ BRANCH } lacks in ${ root }; run `
      + 'the count with no base once the branch it was built on has merged',
  });
});

// later landed straight on main, which then holds the tip and no commit
// feature lacks.
test('counts from the base when a default branch already holds the tip', (t) => {
  const root = makeRepository(t, []);

  commitFiles(root, [['a.ts', makeLines(20)]]);
  runGit(['checkout', '--quiet', '-b', 'later'], root);
  commitFiles(root, [['b.ts', makeLines(7)]]);
  runGit(['update-ref', 'refs/heads/main', 'later'], root);

  assert.deepEqual(countCodeLinesFromBase(root, { tip: 'later', base: BRANCH }, process.env), {
    kind: 'count',
    range: `${ getHead(root, BRANCH) }..${ getHead(root, 'later') }`,
    lines: 7,
  });
});

// git takes a branch whose name starts with a hyphen through update-ref,
// and would read it as an option without --end-of-options.
test('reads a tip that starts with a hyphen as a name, never an option', (t) => {
  const root = makeRepository(t, []);

  commitFiles(root, [['a.ts', makeLines(3)]]);
  runGit(['update-ref', 'refs/heads/-x', BRANCH], root);

  assert.deepEqual(
    countCodeLines(root, '-x', process.env),
    { kind: 'count', range: getRange(root), lines: 3 },
  );
});

// The repository's own init.defaultBranch, so the person's global one is not
// named.
test('fails when no default branch exists', (t) => {
  const root = makeTempRepo(t);

  runGit(['config', 'init.defaultBranch', 'develop'], root);
  runGit(['symbolic-ref', 'HEAD', 'refs/heads/trunk'], root);
  commitFiles(root, [['a.ts', makeLines(1)]]);

  assert.deepEqual(countCodeLines(root, 'trunk', process.env), {
    kind: 'failure',
    detail: `no default branch in ${ root }: none of refs/heads/main, refs/heads/master, `
      + 'refs/heads/develop exists; the person names it with git config init.defaultBranch',
  });
});

test('fails with the repair step on a remote HEAD that points outside its remote', (t) => {
  const root = makeRepository(t, []);

  runGit(['update-ref', 'refs/remotes/upstream/main', 'main'], root);
  runGit(['symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/upstream/main'], root);

  assert.deepEqual(countCodeLines(root, BRANCH, process.env), {
    kind: 'failure',
    detail: 'cannot read the default branch: refs/remotes/origin/HEAD points to '
      + `refs/remotes/upstream/main; the person repairs the default branch of ${ root }`,
  });
});

// A git on PATH that outlasts runGit's time limit.
test('fails naming the git call that times out', (t) => {
  const root = makeRepository(t, []);
  const bin = makeTempDir(t);

  writeFileSync(join(bin, 'git'), '#!/bin/sh\nexec sleep 10\n', { mode: 0o755 });

  const env = { ...process.env, PATH: `${ bin }${ delimiter }${ process.env.PATH ?? '' }` };

  assert.deepEqual(countCodeLines(root, BRANCH, env), {
    kind: 'failure',
    detail: `git rev-parse --verify --quiet --end-of-options ${ BRANCH }^{commit}: spawnSync `
      + `git ETIMEDOUT; the person runs that git command in ${ root } to see why`,
  });
});
