import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  recordRestorePoint,
} from '../../../../../../hooks/claude/delegator/afk/restore-point/record-restore-point.ts';
import { getGit } from '../../../../../../hooks/claude/delegator/afk/undo/get-git.ts';
import {
  restoreRepository,
} from '../../../../../../hooks/claude/delegator/afk/undo/restore-repository.ts';
import { runGit } from '../../../../../helpers/run-git.ts';
import { makeAfkRun } from '../helpers/make-afk-run.ts';

const PAST_A_SECOND_MS = 1100;
const FILES = [{ path: 'a.md', text: 'a\n' }, { path: '.gitignore', text: '*.log\n' }];

test('brings back a detached HEAD, an unstaged change and an ignored file as it is', (t) => {
  const root = makeAfkRun(t, { files: FILES }).projectRoot;
  const branch = read(root, ['symbolic-ref', '--short', 'HEAD']);

  runGit(['checkout', '--quiet', '--detach'], root);
  writeFileSync(join(root, 'a.md'), 'unstaged\n');

  const target = recordRestorePoint(root, 'refs/yapus/afk/run');
  const head = read(root, ['rev-parse', 'HEAD']);

  runGit(['checkout', '--quiet', '-f', branch], root);
  runGit(['commit', '--quiet', '--allow-empty', '--message', 'later'], root);
  writeFileSync(join(root, 'run.log'), 'run\n');
  restoreRepository(getGit(root), target);

  assert.deepEqual(
    [
      read(root, ['rev-parse', 'HEAD']),
      read(root, ['rev-parse', '--abbrev-ref', 'HEAD']),
      runGit(['status', '--porcelain', '--ignored'], root),
      readFileSync(join(root, 'run.log'), 'utf8'),
    ],
    [head, 'HEAD', ' M a.md\n!! .yapus/\n!! run.log\n', 'run\n'],
  );
});

test('leaves the directory of runs when its ignore file is gone', (t) => {
  const run = makeAfkRun(t, { files: FILES });
  const root = run.projectRoot;
  const target = recordRestorePoint(root, 'refs/yapus/afk/run');
  const record = join(run.state.runDirectory, 'record.jsonl');

  writeFileSync(record, '{}\n');
  rmSync(join(root, '.yapus', 'afk', '.gitignore'));
  restoreRepository(getGit(root), target);

  assert.equal(existsSync(record), true);
});

test('brings back a file changed in the second the index was written', (t) => {
  const root = makeAfkRun(t, { files: FILES }).projectRoot;
  const target = recordRestorePoint(root, 'refs/yapus/afk/run');

  writeFileSync(join(root, 'a.md'), 'a\n');
  runGit(['add', 'a.md'], root);
  writeFileSync(join(root, 'a.md'), 'z\n');
  // The copy of the index is made in a later second than the index.
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, PAST_A_SECOND_MS);
  restoreRepository(getGit(root), target);

  assert.equal(readFileSync(join(root, 'a.md'), 'utf8'), 'a\n');
});

function read(root: string, args: readonly string[]): string {
  return runGit(args, root).trim();
}
