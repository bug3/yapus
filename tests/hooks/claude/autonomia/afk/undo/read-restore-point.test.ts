import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  writeRestorePoint,
} from '../../../../../../hooks/claude/autonomia/afk/restore-point/write-restore-point.ts';
import {
  recordRestorePoint,
  type RestorePoint,
} from '../../../../../../hooks/claude/autonomia/afk/restore-point/record-restore-point.ts';
import { getGit } from '../../../../../../hooks/claude/autonomia/afk/undo/get-git.ts';
import {
  getPointRefusal,
  parseRestorePoint,
  readRestorePoint,
} from '../../../../../../hooks/claude/autonomia/afk/undo/read-restore-point.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';
import { runGit } from '../../../../../helpers/run-git.ts';
import { makeAfkRun } from '../../../shared/afk/helpers/make-afk-run.ts';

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

test('passes a point that matches the refs git keeps and names each kind of mismatch', (t) => {
  const root = makeAfkRun(t).projectRoot;
  const kept = 'refs/yapus/afk/run';

  runGit(['branch', 'a'], root);
  runGit(['commit', '--quiet', '--allow-empty', '--message', 'b'], root);
  runGit(['branch', 'b'], root);

  const point = recordRestorePoint(root, kept);
  const a = point.refs['refs/heads/a'] ?? '';
  const b = point.refs['refs/heads/b'] ?? '';
  const git = getGit(root);
  const refuse = (changed: Partial<RestorePoint>): string | undefined =>
    getPointRefusal(git, { ...point, ...changed }, kept);
  const joined = `refs/heads/a ${ a }\nrefs/heads/b`;

  assert.deepEqual(
    [
      getPointRefusal(git, point, kept),
      refuse({ refs: Object.fromEntries([['refs/notes/x', a]]) }),
      refuse({ refs: Object.fromEntries([[joined, b]]) }),
      refuse({ index: 'abc' }),
      refuse({ branch: 'refs/heads/a..b' }),
      refuse({ index: point.workingTree }),
      refuse({ refs: { ...point.refs, ...Object.fromEntries([['refs/heads/a', b]]) } }),
      refuse({ head: 'f'.repeat(40) }),
    ],
    [
      undefined,
      'it names "refs/notes/x", not a branch, a tag or an object id',
      `it names ${ JSON.stringify(joined) }, not a branch, a tag or an object id`,
      'it names "abc", not a branch, a tag or an object id',
      'its branch "refs/heads/a..b" is not a branch name git accepts',
      `its index or working tree differs from ${ kept }`,
      `its branches and tags differ from those under ${ kept }`,
      `its head differs from the parent of ${ kept }/index`,
    ],
  );
});

test('passes a branch whose name holds a space git accepts beyond ASCII', (t) => {
  const root = makeAfkRun(t).projectRoot;
  const kept = 'refs/yapus/afk/run';

  runGit(['branch', 'no\u00a0break'], root);

  assert.equal(getPointRefusal(getGit(root), recordRestorePoint(root, kept), kept), undefined);
});
