import assert from 'node:assert/strict';
import {
  chmodSync, existsSync, mkdirSync, readFileSync, readlinkSync, rmSync, statSync, symlinkSync,
  utimesSync, writeFileSync,
} from 'node:fs';
import { basename, join } from 'node:path';
import { test, type TestContext } from 'node:test';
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

test('a competing git add cannot be lost between undo capture and replacement', (t) => {
  const { cwd, env, root } = makeLab(t);
  const target = { cwd, env, id: 'owner' };
  const source = join(cwd, 'src/words.ts');
  const hooks = join(root, 'hooks');

  saveHandover(target, []);
  writeFileSync(source, 'staged\n');
  runGit(['commit', '-qam', 'test(project): update words'], cwd);
  writeFileSync(source, 'human\n');
  mkdirSync(hooks);
  writeFileSync(join(hooks, 'reference-transaction'), [
    '#!/bin/sh',
    'if test "$1" = prepared && grep -q " refs/heads/"; then',
    '  git add -- src/words.ts 2>.git/contender || exit 0',
    'fi', '',
  ].join('\n'), { mode: 0o700 });
  runGit(['config', 'core.hooksPath', hooks], cwd);
  undo(target);
  assert.match(readFileSync(join(cwd, '.git/contender'), 'utf8'), /index\.lock/);
  assert.equal(existsSync(join(cwd, '.git/index.lock')), false);
  undo(target);
  assert.equal(runGit(['show', ':src/words.ts'], cwd), 'staged\n');
  assert.equal(readFileSync(source, 'utf8'), 'human\n');
});

test('temporary undo writes cannot expire a live split index base', (t) => {
  const { cwd, env } = makeLab(t);
  const target = { cwd, env, id: 'active-split' };
  const git = (...args: string[]) => runGit(args, cwd).trim();

  git('config', 'core.splitIndex', 'true');
  git('config', 'splitIndex.sharedIndexExpire', 'now');
  git('config', 'splitIndex.maxPercentChange', '0');
  git('update-index', '--split-index');
  saveHandover(target, []);
  writeFileSync(join(cwd, 'src/words.ts'), 'stage\n');
  git('add', 'src');
  const shared = git('rev-parse', '--path-format=absolute', '--shared-index-path');
  const base = readFileSync(shared);

  writeFileSync(join(cwd, 'new.txt'), 'human\n');
  utimesSync(shared, 1, 1);
  undo(target);
  assert.deepEqual(readFileSync(shared), base);
  undo(target);
  assert.equal(git('show', ':src/words.ts'), 'stage');
  assert.equal(readFileSync(join(cwd, 'new.txt'), 'utf8'), 'human\n');
});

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

test('an index timestamp with a fractional millisecond cannot move forward on undo', (t) => {
  const { cwd, env } = makeLab(t);
  const target = { cwd, env, id: 'precision' };
  const { index } = location(target);
  const stamp = 1735776000.0008;

  utimesSync(index, stamp, stamp);
  const before = statSync(index, { bigint: true }).mtimeNs;
  const folder = saveHandover(target, []);

  writeFileSync(join(cwd, 'src/words.ts'), 'changed\n');
  undo(target);
  const after = statSync(index, { bigint: true }).mtimeNs;

  assert.ok(after <= before);
  assert.ok(before - after <= 2000n);
  assert.equal(readRecord(join(folder, 'manifest.json')).indexMtime, String(before));
});

function futureIndex(t: TestContext) {
  const { cwd, env } = makeLab(t);
  const target = { cwd, env, id: 'clock' };
  const git = (...args: string[]) => runGit(args, cwd).trim();
  const source = join(cwd, 'src/words.ts');
  const index = join(cwd, '.git/index');
  const future = Math.ceil(Date.now() / 1000) + 3600;

  git('config', 'core.trustctime', 'false');
  git('config', 'core.checkStat', 'minimal');
  writeFileSync(source, 'initial stage\n');
  utimesSync(source, future, future);
  git('add', 'src');
  git('write-tree');
  utimesSync(index, future + 60, future + 60);
  writeFileSync(source, 'other content\n');
  utimesSync(source, future, future);

  return { source, index, target, git };
}

test('normalizing a future index cannot turn a stat-only change into a cache repair', (t) => {
  const { source, index, target } = futureIndex(t);
  const before = readFileSync(index);

  saveHandover(target, []);
  undo(target);
  assert.deepEqual(readFileSync(index), before);
  assert.equal(readFileSync(source, 'utf8'), 'other content\n');
});

test('a future index cannot hide same-size working changes on either undo', (t) => {
  const { source, index, target, git } = futureIndex(t);
  const before = readFileSync(index);

  saveHandover(target, []);
  writeFileSync(source, 'after handoff\n');
  git('add', 'src');
  undo(target);
  assert.deepEqual(readFileSync(index), before);
  assert.equal(git('show', ':src/words.ts'), 'initial stage');
  assert.equal(readFileSync(source, 'utf8'), 'other content\n');
  undo(target);
  assert.equal(readFileSync(source, 'utf8'), 'after handoff\n');
});

test('changing fsmonitor tokens do not replace an intact saved index', (t) => {
  const { cwd, env, root } = makeLab(t);
  const target = { cwd, env, id: 'monitor' };
  const hook = join(root, 'monitor');
  const index = join(cwd, '.git/index');
  const log = join(root, 'tokens');

  writeFileSync(hook, [
    '#!/bin/sh', `echo "$$" >> "${ log }"`, 'printf "%s\\000/\\000" "$$"', '',
  ].join('\n'), { mode: 0o755 });
  runGit(['config', 'core.fsmonitor', hook], cwd);
  runGit(['config', 'core.fsmonitorHookVersion', '2'], cwd);
  runGit(['config', 'core.untrackedCache', 'true'], cwd);
  runGit(['update-index', '--force-write-index'], cwd);
  const before = readFileSync(index);

  assert.ok(before.includes('FSMN'));
  saveHandover(target, []);
  assert.deepEqual(readFileSync(index), before);
  writeFileSync(join(cwd, 'src/words.ts'), 'new contents\n');
  runGit(['add', 'src/words.ts'], cwd);
  const later = readFileSync(index);

  undo(target);
  assert.deepEqual(readFileSync(index), before);
  undo(target);
  assert.deepEqual(readFileSync(index), later);
  assert.ok(new Set(readFileSync(log, 'utf8').trim().split('\n')).size > 1);
  assert.equal(runGit(['config', 'core.fsmonitor'], cwd).trim(), hook);
});

test('resets the saved time on an existing split base after Git refreshes it', (t) => {
  const { cwd, env } = makeLab(t);
  const target = { cwd, env, id: 'existing' };

  runGit(['update-index', '--split-index'], cwd);
  const base = runGit(['rev-parse', '--path-format=absolute', '--shared-index-path'], cwd).trim();
  const stamp = 1735776000.0008;

  utimesSync(base, stamp, stamp);
  const original = statSync(base, { bigint: true }).mtimeNs;
  const folder = saveHandover(target, []);
  const bytes = readFileSync(base);

  assert.equal(readRecord(join(folder, 'manifest.json')).sharedMtime, String(original));
  utimesSync(base, 1, 1);
  writeFileSync(join(cwd, 'src/words.ts'), 'changed\n');
  undo(target);
  assert.deepEqual(readFileSync(base), bytes);
  const restored = statSync(base, { bigint: true }).mtimeNs;

  assert.ok(restored <= original);
  assert.ok(original - restored <= 2000n);
});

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
