import assert from 'node:assert/strict';
import {
  appendFileSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  symlinkSync,
} from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  getRunIndexPath,
} from '../../../../../../hooks/claude/shared/afk/state/get-run-state-path.ts';
import {
  addRunToIndex,
  getRunWorkRoot,
  isRunIndexed,
  readRunIndex,
  removeRunFromIndex,
} from '../../../../../../hooks/claude/shared/afk/run-index/read-run-index.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';

const FIRST_ID = '2026-11-30T11-23-04Z';
const SECOND_ID = '2026-11-30T12-00-00Z';

test('reads no entry from a data dir with no index', (t) => {
  assert.deepEqual(readRunIndex(join(makeTempDir(t), 'absent')), []);
});

test('reads back each run added, in order, under its real path', (t) => {
  const dataDir = makeTempDir(t);
  const runs = makeTempDir(t);
  const link = join(makeTempDir(t), 'link');

  mkdirSync(join(runs, 'first'));
  mkdirSync(join(runs, 'second'));
  symlinkSync(runs, link);
  addRunToIndex(dataDir, { runDirectory: join(link, 'first'), runId: FIRST_ID });
  addRunToIndex(dataDir, { runDirectory: join(runs, 'second'), runId: SECOND_ID });

  assert.deepEqual(readRunIndex(dataDir), [
    { runDirectory: realpathSync(join(runs, 'first')), runId: FIRST_ID },
    { runDirectory: realpathSync(join(runs, 'second')), runId: SECOND_ID },
  ]);
});

test('leaves out the entries of a run a later removal line names', (t) => {
  const dataDir = makeTempDir(t);
  const runDirectory = realpathSync(makeTempDir(t));
  const other = realpathSync(makeTempDir(t));

  addRunToIndex(dataDir, { runDirectory: other, runId: FIRST_ID });
  addRunToIndex(dataDir, { runDirectory, runId: SECOND_ID });
  removeRunFromIndex(dataDir, { runDirectory, runId: SECOND_ID });

  assert.deepEqual(readRunIndex(dataDir), [{ runDirectory: other, runId: FIRST_ID }]);
});

test('appends a removal line and keeps the lines before it as they were', (t) => {
  const dataDir = makeTempDir(t);
  const runDirectory = realpathSync(makeTempDir(t));
  const other = realpathSync(makeTempDir(t));
  const entry = JSON.stringify({ runDirectory: other, runId: FIRST_ID });

  addRunToIndex(dataDir, { runDirectory, runId: SECOND_ID });
  removeRunFromIndex(dataDir, { runDirectory, runId: SECOND_ID });
  addRunToIndex(dataDir, { runDirectory: other, runId: FIRST_ID });

  const lines = readFileSync(getRunIndexPath(dataDir), 'utf8').split('\n');

  assert.deepEqual(
    [lines[0], lines[2], lines.length],
    [JSON.stringify({ runDirectory, runId: SECOND_ID }), entry, 4],
  );
});

test('leaves out a line that is no entry', (t) => {
  const dataDir = makeTempDir(t);
  const runDirectory = makeTempDir(t);

  addRunToIndex(dataDir, { runDirectory, runId: FIRST_ID });
  appendFileSync(getRunIndexPath(dataDir), '{\n[]\n{"runDirectory":1,"runId":"x"}\n\n');

  assert.deepEqual(readRunIndex(dataDir), [
    { runDirectory: realpathSync(runDirectory), runId: FIRST_ID },
  ]);
});

test('names a run directory through a link with its run id, and no other', (t) => {
  const dataDir = makeTempDir(t);
  const runDirectory = makeTempDir(t);
  const link = join(makeTempDir(t), 'link');

  symlinkSync(runDirectory, link);
  addRunToIndex(dataDir, { runDirectory, runId: FIRST_ID });

  const index = readRunIndex(dataDir);

  assert.deepEqual(
    [
      isRunIndexed(index, link, FIRST_ID),
      isRunIndexed(index, runDirectory, SECOND_ID),
      isRunIndexed(index, makeTempDir(t), FIRST_ID),
      isRunIndexed(index, join(runDirectory, 'gone'), FIRST_ID),
    ],
    [true, false, false, false],
  );
});

test('gives the state root a run directory lies under for an entry with no work root', (t) => {
  const dataDir = makeTempDir(t);
  const stateRoot = makeTempDir(t);
  const runDirectory = makeRunDirectory(stateRoot);

  addRunToIndex(dataDir, { runDirectory, runId: FIRST_ID });

  assert.equal(getRunWorkRoot(readRunIndex(dataDir), runDirectory), stateRoot);
});

test('gives the work root the entry of a run directory names', (t) => {
  const dataDir = makeTempDir(t);
  const runDirectory = makeRunDirectory(makeTempDir(t));
  const workRoot = makeTempDir(t);

  addRunToIndex(dataDir, { runDirectory, runId: FIRST_ID, workRoot });

  assert.equal(getRunWorkRoot(readRunIndex(dataDir), runDirectory), workRoot);
});

// A run directory <state root>/.yapus/afk/<YYYY-MM>/<name>, made.
function makeRunDirectory(stateRoot: string): string {
  const runDirectory = join(stateRoot, '.yapus', 'afk', 'claude', '2026-11', 's1', '30T11-23-04Z');

  mkdirSync(runDirectory, { recursive: true });

  return runDirectory;
}
