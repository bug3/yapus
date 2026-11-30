import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  readRunRows,
} from '../../../../../../hooks/claude/delegator/afk/record/read-run-rows.ts';
import {
  restoreBackups,
  saveOriginals,
} from '../../../../../../hooks/claude/delegator/afk/undo/restore-backups.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';

const TIME = '2026-11-30T22:00:00.000Z';

test('puts each copy back, makes the directories, and removes a file with no copy', (t) => {
  const directory = makeTempDir(t);
  const changed = join(directory, 'changed.txt');
  const deleted = join(directory, 'gone', 'deleted.txt');
  const created = join(directory, 'created.txt');

  writeFileSync(changed, 'present\n');
  writeFileSync(created, 'created\n');
  writeFileSync(join(directory, 'changed.copy'), 'before\n');
  writeFileSync(join(directory, 'deleted.copy'), 'deleted before\n');

  const restored = restoreBackups([
    { original: changed, copy: join(directory, 'changed.copy') },
    { original: deleted, copy: join(directory, 'deleted.copy') },
    { original: created, copy: undefined },
  ]);

  assert.deepEqual(
    [restored, readFileSync(changed, 'utf8'), readFileSync(deleted, 'utf8'), existsSync(created)],
    [[changed, deleted, created], 'before\n', 'deleted before\n', false],
  );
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
