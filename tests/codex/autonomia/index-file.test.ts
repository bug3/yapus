import assert from 'node:assert/strict';
import {
  chmodSync, existsSync, readFileSync, readlinkSync, rmSync, statSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { basename, join } from 'node:path';
import { test } from 'node:test';
import { location } from '../../../hooks/codex/autonomia/undo/location.ts';
import { saveHandover, undo } from '../../../hooks/codex/autonomia/undo/undo.ts';
import { readRecord } from '../../../hooks/shared/files/read-record.ts';
import { writeRecord } from '../../../hooks/shared/files/write-record.ts';
import { runGit } from '../../helpers/run-git.ts';
import { makeLab } from '../fixtures/make-lab.ts';

function split(cwd: string, env: NodeJS.ProcessEnv) {
  const target = { cwd, env, id: 'split' };
  const { index } = location(target);
  const git = (...args: string[]) => runGit(args, cwd).trim();
  const file = join(cwd, 'src/words.ts');

  git('update-index', '--split-index');
  const shared = git('rev-parse', '--path-format=absolute', '--shared-index-path');

  assert.match(basename(shared), /^sharedindex\.[a-f\d]+$/);
  chmodSync(shared, 0o640);
  const base = readFileSync(shared);
  const before = readFileSync(index);

  // The preference for the next write need not describe the bytes now on disk.
  git('config', 'core.splitIndex', 'false');
  const folder = saveHandover(target, []);

  git('update-index', '--no-split-index');
  writeFileSync(file, 'later\n');
  git('add', 'src');
  const later = readFileSync(index);

  rmSync(shared, { force: true });
  assert.equal(existsSync(shared), false);

  return { target, index, shared, base, before, later, folder, git, file };
}

test('refuses special mode bits instead of silently stripping them from an index', (t) => {
  const { cwd, env } = makeLab(t);
  const target = { cwd, env, id: 'special' };
  const { index, directory } = location(target);

  chmodSync(index, 0o1600);
  assert.throws(() => saveHandover(target, []), /index mode/i);
  assert.equal(statSync(index).mode & 0o7777, 0o1600);
  assert.equal(existsSync(join(directory, 'restore.json')), false);
});

test('refuses special mode bits on the shared index too', (t) => {
  const { cwd, env } = makeLab(t);
  const target = { cwd, env, id: 'special' };

  runGit(['update-index', '--split-index'], cwd);
  const shared = runGit(['rev-parse', '--path-format=absolute', '--shared-index-path'], cwd);

  chmodSync(shared.trim(), 0o1600);
  assert.throws(() => saveHandover(target, []), /index mode/i);
  assert.equal(statSync(shared.trim()).mode & 0o7777, 0o1600);
  assert.equal(runGit(['for-each-ref', 'refs/yapus'], cwd), '');
});

test('enabling split writes does not invent a base for an ordinary index', (t) => {
  const { cwd, env } = makeLab(t);
  const target = { cwd, env, id: 'ordinary' };
  const { index } = location(target);
  const original = readFileSync(index);

  runGit(['config', 'core.splitIndex', 'true'], cwd);
  const folder = saveHandover(target, []);

  assert.equal(existsSync(join(folder, 'shared-index')), false);
  assert.deepEqual(readFileSync(index), original);
  undo(target);
  assert.deepEqual(readFileSync(index), original);
});

for (const layout of ['main', 'linked']) {
  test(`keeps the expired shared index through two undos in a ${ layout } checkout`, (t) => {
    const lab = makeLab(t);
    const linked = join(lab.root, 'linked');

    runGit(['worktree', 'add', '-qb', 'feat/other', linked], lab.cwd);
    const pair = split(layout === 'main' ? lab.cwd : linked, lab.env);

    undo(pair.target);
    assert.deepEqual(readFileSync(pair.index), pair.before);
    assert.deepEqual(readFileSync(pair.shared), pair.base);
    assert.equal(statSync(pair.shared).mode & 0o777, 0o640);
    assert.match(pair.git('show', ':src/words.ts'), /firstLetters/);
    undo(pair.target);
    assert.deepEqual(readFileSync(pair.index), pair.later);
    assert.equal(pair.git('show', ':src/words.ts'), 'later');
  });
}

test('refuses a missing shared backup before restoring files', (t) => {
  const { cwd, env } = makeLab(t);
  const pair = split(cwd, env);
  const path = join(pair.folder, 'shared-index');

  assert.equal(statSync(path).mode & 0o777, 0o600);
  rmSync(path);
  assert.throws(() => undo(pair.target), /index/i);
  assert.deepEqual(readFileSync(pair.index), pair.later);
  assert.equal(readFileSync(pair.file, 'utf8'), 'later\n');
});

for (const name of ['index', 'shared-index']) {
  test(`refuses a non-private ${ name } backup before restoring files`, (t) => {
    const { cwd, env } = makeLab(t);
    const pair = split(cwd, env);

    chmodSync(join(pair.folder, name), 0o644);
    assert.throws(() => undo(pair.target), /private/);
    assert.deepEqual(readFileSync(pair.index), pair.later);
    assert.equal(readFileSync(pair.file, 'utf8'), 'later\n');
    assert.equal(existsSync(pair.shared), false);
  });
}

test('leaves conflicting shared files and links alone', (t) => {
  const { cwd, env } = makeLab(t);
  const pair = split(cwd, env);

  writeFileSync(pair.shared, 'unrelated');
  assert.throws(() => undo(pair.target), /index/i);
  assert.equal(readFileSync(pair.shared, 'utf8'), 'unrelated');
  rmSync(pair.shared);
  symlinkSync(pair.file, pair.shared);
  assert.throws(() => undo(pair.target), /index/i);
  assert.equal(readlinkSync(pair.shared), pair.file);
  assert.equal(readFileSync(pair.file, 'utf8'), 'later\n');
  assert.deepEqual(readFileSync(pair.index), pair.later);
});

test('a shared index name cannot redirect restoration', (t) => {
  const { cwd, env } = makeLab(t);
  const pair = split(cwd, env);
  const path = join(pair.folder, 'manifest.json');

  writeRecord(path, { ...readRecord(path), sharedName: '../another' });
  assert.throws(() => undo(pair.target), /index/i);
  assert.equal(readFileSync(pair.file, 'utf8'), 'later\n');
  assert.equal(existsSync(join(cwd, 'another')), false);
});
