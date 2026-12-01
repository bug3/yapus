import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { getGit } from '../../../../../../hooks/claude/delegator/afk/undo/get-git.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';
import { makeTempRepo } from '../../../../../helpers/make-temp-repo.ts';

test('gives run the trimmed stdout and throws naming the exit when git writes no error', (t) => {
  const root = makeTempRepo(t);
  const git = getGit(root);

  assert.equal(git.run(['rev-parse', '--is-inside-work-tree']), 'true');
  assert.throws(
    () => git.run(['symbolic-ref', '--quiet', 'refs/heads/none']),
    { message: `git symbolic-ref --quiet refs/heads/none in ${ root }: exit 1` },
  );
});

test('gives read the status 1 and throws past it', (t) => {
  const root = makeTempRepo(t);
  const git = getGit(root);

  assert.deepEqual(
    git.read(['symbolic-ref', '--quiet', 'refs/heads/none']),
    { status: 1, stdout: '' },
  );
  assert.throws(() => git.read(['rev-parse', '--verify', 'refs/heads/none']), {
    message: `git rev-parse --verify refs/heads/none in ${ root }: `
      + 'fatal: Needed a single revision',
  });
});

test('runs with the index file it is given', (t) => {
  const root = makeTempRepo(t);
  const indexFile = join(makeTempDir(t), 'index');
  const git = getGit(root);

  git.run(['read-tree', '--empty'], { indexFile });

  assert.equal(git.run(['write-tree'], { indexFile }), '4b825dc642cb6eb9a060e54bf8d69288fbee4904');
});
