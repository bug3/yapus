import assert from 'node:assert/strict';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  readRunRows,
} from '../../../../../../hooks/claude/delegator/afk/record/read-run-rows.ts';
import {
  getOriginalRefusal,
  restoreBackups,
  saveOriginals,
} from '../../../../../../hooks/claude/delegator/afk/undo/restore-backups.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';

const TIME = '2026-11-30T22:00:00.000Z';
const PARENT_MOVED = 'a parent directory is a link or lies elsewhere than the backup recorded';

test('puts each copy back, makes the directories, and removes a file with no copy', (t) => {
  const directory = realpathSync(makeTempDir(t));
  const changed = join(directory, 'changed.txt');
  const deleted = join(directory, 'gone', 'deleted.txt');
  const created = join(directory, 'created.txt');

  writeFileSync(changed, 'present\n');
  writeFileSync(created, 'created\n');
  writeFileSync(join(directory, 'changed.copy'), 'before\n');
  writeFileSync(join(directory, 'deleted.copy'), 'deleted before\n');

  const outcome = restoreBackups([
    { original: changed, copy: join(directory, 'changed.copy') },
    { original: deleted, copy: join(directory, 'deleted.copy') },
    { original: created, copy: undefined },
  ]);

  assert.deepEqual(
    [outcome, readFileSync(changed, 'utf8'), readFileSync(deleted, 'utf8'), existsSync(created)],
    [
      { restored: [changed, deleted, created], skipped: [] },
      'before\n',
      'deleted before\n',
      false,
    ],
  );
});

test('skips a file whose parent directory was replaced by a link, and goes on', (t) => {
  const directory = realpathSync(makeTempDir(t));
  const elsewhere = realpathSync(makeTempDir(t));
  const linked = join(directory, 'config', 'key.txt');
  const kept = join(directory, 'kept.txt');

  writeFileSync(join(directory, 'key.copy'), 'planted\n');
  writeFileSync(join(directory, 'kept.copy'), 'kept\n');
  writeFileSync(join(elsewhere, 'key.txt'), 'theirs\n');
  symlinkSync(elsewhere, join(directory, 'config'));

  const outcome = restoreBackups([
    { original: linked, copy: join(directory, 'key.copy') },
    { original: join(directory, 'config', 'gone', 'new.txt'), copy: undefined },
    { original: kept, copy: join(directory, 'kept.copy') },
  ]);

  assert.deepEqual(
    [outcome, readFileSync(join(elsewhere, 'key.txt'), 'utf8'), readFileSync(kept, 'utf8')],
    [
      {
        restored: [kept],
        skipped: [
          { original: linked, reason: PARENT_MOVED },
          { original: join(directory, 'config', 'gone', 'new.txt'), reason: PARENT_MOVED },
        ],
      },
      'theirs\n',
      'kept\n',
    ],
  );
});

test('puts a link back as a link and writes no copy through a present link', (t) => {
  const directory = realpathSync(makeTempDir(t));
  const elsewhere = realpathSync(makeTempDir(t));
  const linked = join(directory, 'bin');
  const replaced = join(directory, 'config.txt');

  symlinkSync(join('..', 'target'), join(directory, 'bin.copy'));
  writeFileSync(join(directory, 'config.copy'), 'before\n');
  writeFileSync(join(elsewhere, 'theirs.txt'), 'theirs\n');
  symlinkSync(join(elsewhere, 'theirs.txt'), replaced);

  const outcome = restoreBackups([
    { original: linked, copy: join(directory, 'bin.copy') },
    { original: replaced, copy: join(directory, 'config.copy') },
  ]);

  assert.deepEqual(
    [
      outcome,
      readlinkSync(linked),
      lstatSync(replaced).isFile(),
      readFileSync(join(elsewhere, 'theirs.txt'), 'utf8'),
    ],
    [{ restored: [linked, replaced], skipped: [] }, join('..', 'target'), true, 'theirs\n'],
  );
});

test('skips a file under a dangling link and goes on', (t) => {
  const directory = realpathSync(makeTempDir(t));
  const dangling = join(directory, 'gone', 'deep', 'file.txt');
  const kept = join(directory, 'kept.txt');

  symlinkSync(join(directory, 'nowhere'), join(directory, 'gone'));
  writeFileSync(join(directory, 'file.copy'), 'planted\n');
  writeFileSync(join(directory, 'kept.copy'), 'kept\n');

  assert.deepEqual(
    restoreBackups([
      { original: dangling, copy: join(directory, 'file.copy') },
      { original: kept, copy: join(directory, 'kept.copy') },
    ]),
    { restored: [kept], skipped: [{ original: dangling, reason: PARENT_MOVED }] },
  );
});

test('skips a file whose parent directory was replaced by a file, and goes on', (t) => {
  const directory = realpathSync(makeTempDir(t));
  const near = join(directory, 'dir', 'file.txt');
  const deep = join(directory, 'dir', 'sub', 'file.txt');
  const kept = join(directory, 'kept.txt');

  writeFileSync(join(directory, 'dir'), 'a file now\n');
  writeFileSync(join(directory, 'file.copy'), 'before\n');
  writeFileSync(join(directory, 'kept.copy'), 'kept\n');

  assert.deepEqual(
    restoreBackups([
      { original: near, copy: join(directory, 'file.copy') },
      { original: deep, copy: undefined },
      { original: kept, copy: join(directory, 'kept.copy') },
    ]),
    {
      restored: [kept],
      skipped: [
        { original: near, reason: PARENT_MOVED },
        { original: deep, reason: PARENT_MOVED },
      ],
    },
  );
});

test('refuses an original that is not a file and passes an absent one', (t) => {
  const directory = realpathSync(makeTempDir(t));

  mkdirSync(join(directory, 'folder'));

  assert.deepEqual(
    [
      getOriginalRefusal(join(directory, 'folder')),
      getOriginalRefusal(join(directory, 'absent', 'file.txt')),
    ],
    ['it is neither a file nor a link', undefined],
  );
});

test('saves a link original as a link', (t) => {
  const runDirectory = makeTempDir(t);
  const outside = realpathSync(makeTempDir(t));
  const undoDirectory = join(runDirectory, 'backups', 'undo_2026-11-30T22-00-00Z');
  const link = join(outside, 'bin');

  symlinkSync(join(outside, 'missing'), link);
  saveOriginals([{ original: link, copy: undefined }], {
    runDirectory,
    undoDirectory,
    time: TIME,
  });

  assert.equal(readlinkSync(join(undoDirectory, link)), join(outside, 'missing'));
});

test('copies each present original aside with a row and returns the absent ones', (t) => {
  const runDirectory = makeTempDir(t);
  const outside = makeTempDir(t);
  const undoDirectory = join(runDirectory, 'backups', 'undo_2026-11-30T22-00-00Z');
  const present = join(outside, 'present.txt');
  const absent = join(outside, 'absent.txt');

  writeFileSync(present, 'present\n');

  const missing = saveOriginals(
    [{ original: present, copy: undefined }, { original: absent, copy: join(outside, 'copy') }],
    { runDirectory, undoDirectory, time: TIME },
  );

  assert.deepEqual(
    [
      missing,
      readFileSync(join(undoDirectory, present), 'utf8'),
      readRunRows(runDirectory).map(({ fields }) => fields),
    ],
    [
      [absent],
      'present\n',
      [{
        n: 1,
        time: TIME,
        kind: 'backup',
        original: present,
        copy: join(undoDirectory, present),
        bytes: 'present\n'.length,
      }],
    ],
  );
});
