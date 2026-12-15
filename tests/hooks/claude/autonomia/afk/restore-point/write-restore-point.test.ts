import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  recordRestorePoint,
} from '../../../../../../hooks/claude/autonomia/afk/restore-point/record-restore-point.ts';
import {
  writeRestorePoint,
} from '../../../../../../hooks/claude/autonomia/afk/restore-point/write-restore-point.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';
import { runGit } from '../../../../../helpers/run-git.ts';
import { makeAfkRun } from '../../../shared/afk/helpers/make-afk-run.ts';

const HEAD = 'a'.repeat(40);
const WRITTEN = {
  head: HEAD,
  refs: Object.fromEntries([['refs/heads/main', HEAD]]),
  index: 'b'.repeat(40),
  workingTree: 'c'.repeat(40),
};
const DETACHED = { ...WRITTEN, branch: undefined };

test('writes refs.json in the run directory that reads back equal to the point', (t) => {
  const run = makeAfkRun(t, { files: [{ path: 'a.md', text: 'a\n' }] });

  writeFileSync(join(run.projectRoot, 'a.md'), 'changed\n');
  runGit(['tag', 'v1'], run.projectRoot);

  const point = recordRestorePoint(run.projectRoot, 'refs/yapus/afk/run');
  const path = writeRestorePoint(run.state.runDirectory, point);

  assert.deepEqual(
    [path, JSON.parse(readFileSync(path, 'utf8'))],
    [join(run.state.runDirectory, 'refs.json'), point],
  );
});

test('leaves an absent branch out of the file', (t) => {
  const path = writeRestorePoint(makeTempDir(t), DETACHED);

  assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), WRITTEN);
});

test('throws when the run directory does not exist', (t) => {
  assert.throws(() => writeRestorePoint(join(makeTempDir(t), 'missing'), DETACHED), /ENOENT/u);
});
