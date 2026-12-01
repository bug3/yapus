import assert from 'node:assert/strict';
import {
  closeSync,
  existsSync,
  ftruncateSync,
  mkdirSync,
  openSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import {
  guardReasons,
} from '../../../../../../../hooks/claude/delegator/afk/guard/bash/guard-reasons.ts';
import {
  backUpPaths,
} from '../../../../../../../hooks/claude/delegator/afk/guard/tools/back-up-paths.ts';
import {
  toolReasons,
} from '../../../../../../../hooks/claude/delegator/afk/guard/tools/tool-reasons.ts';
import {
  readRunRows,
} from '../../../../../../../hooks/claude/delegator/afk/record/read-run-rows.ts';
import { makeTempDir } from '../../../../../../helpers/make-temp-dir.ts';

interface Fixture {
  readonly outside: string;
  readonly runDirectory: string;
}

const TIME = '2026-11-30T12:00:00.000Z';
const LATER = '2026-11-30T12:05:00.000Z';
// The bytes of an original that holds every byte value.
const BINARY = Buffer.from([0x00, 0x0a, 0x0d, 0x7f, 0x80, 0xff]);

// A directory outside any project with files to copy, and an empty run
// directory.
function makeFixture(t: TestContext): Fixture {
  const outside = realpathSync(makeTempDir(t));
  const runDirectory = realpathSync(makeTempDir(t));

  writeFileSync(join(outside, 'a.bin'), BINARY);
  writeFileSync(join(outside, 'b.txt'), 'b\n');

  return { outside, runDirectory };
}

// A sparse file of the given size, which takes no room on the disk.
function makeSparseFile(path: string, bytes: number): void {
  const descriptor = openSync(path, 'w');

  ftruncateSync(descriptor, bytes);
  closeSync(descriptor);
}

test('copies a file byte for byte under its absolute path', (t) => {
  const { outside, runDirectory } = makeFixture(t);
  const original = join(outside, 'a.bin');

  backUpPaths([original], runDirectory, TIME);

  assert.deepEqual(readFileSync(join(runDirectory, 'backups', original)), BINARY);
});

test('writes a backup row for each copy and returns its number', (t) => {
  const { outside, runDirectory } = makeFixture(t);
  const a = join(outside, 'a.bin');
  const b = join(outside, 'b.txt');
  const copyOfA = join(runDirectory, 'backups', a);
  const copyOfB = join(runDirectory, 'backups', b);

  assert.deepEqual(backUpPaths([a, b], runDirectory, TIME), { kind: 'copied', rows: [1, 2] });
  assert.deepEqual(readRunRows(runDirectory).map(({ fields }) => fields), [
    { n: 1, time: TIME, kind: 'backup', original: a, copy: copyOfA, bytes: 6 },
    { n: 2, time: TIME, kind: 'backup', original: b, copy: copyOfB, bytes: 2 },
  ]);
});

test('keeps the first copy of a file the run backed up before', (t) => {
  const { outside, runDirectory } = makeFixture(t);
  const original = join(outside, 'b.txt');

  backUpPaths([original], runDirectory, TIME);
  writeFileSync(original, 'changed by the run\n');

  assert.deepEqual(backUpPaths([original], runDirectory, LATER), { kind: 'copied', rows: [] });
  assert.equal(readFileSync(join(runDirectory, 'backups', original), 'utf8'), 'b\n');
});

// Two spellings of one path pass the look for a copy together, so the second
// meets the copy the first created, as a step running at the same time does.
test('writes one row when a copy appears after the look for it', (t) => {
  const { outside, runDirectory } = makeFixture(t);
  const original = join(outside, 'b.txt');

  assert.deepEqual(
    backUpPaths([original, `${ outside }//b.txt`], runDirectory, TIME),
    { kind: 'copied', rows: [1] },
  );
});

test('copies a link as a link', (t) => {
  const { outside, runDirectory } = makeFixture(t);
  const link = join(outside, 'link');

  symlinkSync('b.txt', link);
  backUpPaths([link], runDirectory, TIME);

  assert.equal(readlinkSync(join(runDirectory, 'backups', link)), 'b.txt');
});

test('takes a path below a copied link as held and copies nothing', (t) => {
  const { outside, runDirectory } = makeFixture(t);
  const target = realpathSync(makeTempDir(t));
  const original = join(outside, 'pkg');

  symlinkSync(target, original);
  backUpPaths([original], runDirectory, TIME);
  rmSync(original);
  mkdirSync(original);
  writeFileSync(join(original, 'f.txt'), 'new\n');

  assert.deepEqual(
    backUpPaths([join(original, 'f.txt')], runDirectory, LATER),
    { kind: 'copied', rows: [] },
  );
});

test('writes nothing through a copied link', (t) => {
  const { outside, runDirectory } = makeFixture(t);
  const target = realpathSync(makeTempDir(t));
  const original = join(outside, 'pkg');

  symlinkSync(target, original);
  backUpPaths([original], runDirectory, TIME);
  rmSync(original);
  mkdirSync(original);
  writeFileSync(join(original, 'f.txt'), 'new\n');
  backUpPaths([join(original, 'f.txt')], runDirectory, LATER);

  assert.equal(existsSync(join(target, 'f.txt')), false);
});

test('copies nothing for a path that does not exist', (t) => {
  const { outside, runDirectory } = makeFixture(t);

  assert.deepEqual(
    backUpPaths([join(outside, 'gone.txt')], runDirectory, TIME),
    { kind: 'copied', rows: [] },
  );
});

test('refuses copies over 100 MB in all as size and copies nothing', (t) => {
  const { outside, runDirectory } = makeFixture(t);
  const large = join(outside, 'large.bin');

  makeSparseFile(large, 100 * 1000 * 1000);

  assert.deepEqual(backUpPaths([large, join(outside, 'b.txt')], runDirectory, TIME), {
    kind: 'refuse',
    guard: 'no-backup',
    cause: 'size',
    reason: guardReasons.skip(toolReasons.size(101, 100)),
  });
  assert.equal(existsSync(join(runDirectory, 'backups')), false);
});

test('copies exactly 100 MB in all', (t) => {
  const { outside, runDirectory } = makeFixture(t);
  const large = join(outside, 'large.bin');

  makeSparseFile(large, 100 * 1000 * 1000);

  assert.deepEqual(backUpPaths([large], runDirectory, TIME), { kind: 'copied', rows: [1] });
});
