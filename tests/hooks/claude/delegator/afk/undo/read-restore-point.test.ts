import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  writeRestorePoint,
} from '../../../../../../hooks/claude/delegator/afk/restore-point/write-restore-point.ts';
import {
  parseRestorePoint,
  readRestorePoint,
} from '../../../../../../hooks/claude/delegator/afk/undo/read-restore-point.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';

const POINT = {
  branch: 'refs/heads/main',
  head: 'a'.repeat(40),
  refs: Object.fromEntries([['refs/heads/main', 'a'.repeat(40)]]),
  index: 'b'.repeat(40),
  workingTree: 'c'.repeat(40),
};

test('reads back the point writeRestorePoint writes, a detached one included', (t) => {
  const attached = makeTempDir(t);
  const detached = makeTempDir(t);

  writeRestorePoint(attached, POINT);
  writeRestorePoint(detached, { ...POINT, branch: undefined, head: undefined });

  assert.deepEqual(
    [readRestorePoint(join(attached, 'refs.json')), readRestorePoint(join(detached, 'refs.json'))],
    [POINT, { ...POINT, branch: undefined, head: undefined }],
  );
});

test('throws naming the file when it holds another form or no JSON', (t) => {
  const directory = makeTempDir(t);
  const shape = join(directory, 'shape.json');
  const text = join(directory, 'text.json');

  writeFileSync(shape, JSON.stringify({ ...POINT, index: 1 }));
  writeFileSync(text, 'not json');

  assert.throws(() => readRestorePoint(shape), {
    message: `${ shape } holds no restore point: branch, head, refs, index, workingTree`,
  });
  assert.throws(() => readRestorePoint(text), {
    message: `${ text } holds no restore point: branch, head, refs, index, workingTree`,
  });
});

test('gives undefined for a ref value, a branch or a value that is not a string', () => {
  assert.deepEqual(
    [
      parseRestorePoint({ ...POINT, refs: Object.fromEntries([['refs/heads/main', 1]]) }),
      parseRestorePoint({ ...POINT, branch: 1 }),
      parseRestorePoint([]),
    ],
    [undefined, undefined, undefined],
  );
});
