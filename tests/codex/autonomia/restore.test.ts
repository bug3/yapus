import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import {
  chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync,
  symlinkSync, utimesSync, writeFileSync,
} from 'node:fs';
import { basename, join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { location, type Target } from '../../../hooks/codex/autonomia/undo/location.ts';
import { capturePoint } from '../../../hooks/codex/autonomia/undo/point.ts';
import { recordRestorePoint } from '../../../hooks/shared/afk/restore/record-restore-point.ts';
import { writeRestorePoint } from '../../../hooks/shared/afk/restore/write-restore-point.ts';
import { hashText } from '../../../hooks/shared/files/hash-text.ts';
import { readRecord } from '../../../hooks/shared/files/read-record.ts';
import { writeRecord } from '../../../hooks/shared/files/write-record.ts';
import { saveHandover, undo } from '../../../hooks/codex/autonomia/undo/undo.ts';
import { runGit } from '../../helpers/run-git.ts';
import { makeLab } from '../fixtures/make-lab.ts';

function sample(t: TestContext) {
  const { cwd, root, env } = makeLab(t);
  const target = { cwd, env, id: 'demo' };
  const linked = join(root, 'linked');
  const git = (...args: string[]) => runGit(args, cwd);
  const source = join(cwd, 'src/words.ts');
  const user = join(cwd, 'notes.txt');
  const ignored = join(cwd, 'local.db');

  writeFileSync(join(cwd, '.gitignore'), 'local.db\n');
  git('add', '.gitignore');
  git('commit', '-qm', 'test(project): add ignore file');
  git('tag', 'original');
  git('worktree', 'add', '-qb', 'feat/other', linked);
  writeFileSync(source, 'staged\n');
  git('add', 'src');
  writeFileSync(source, 'unstaged\n');
  chmodSync(source, 0o750);
  writeFileSync(user, 'prior\n', { mode: 0o600 });
  writeFileSync(ignored, 'db before\n', { mode: 0o600 });

  const state = () => ({
    status: git('status', '--porcelain=v1', '-z'),
    branch: git('symbolic-ref', 'HEAD'),
    head: git('rev-parse', 'HEAD'),
    refs: git('for-each-ref', '--format=%(refname) %(objectname)', 'refs/heads', 'refs/tags'),
    index: git('ls-files', '--stage', '-z'),
    indexContent: git('show', ':src/words.ts'),
    disk: readFileSync(source, 'utf8'), user: readFileSync(user, 'utf8'),
    ignored: readFileSync(ignored, 'utf8'), mode: statSync(source).mode & 0o777,
    linked: runGit(['status', '--porcelain'], linked),
  });

  return { cwd, env, linked, target, root, git, source, user, ignored, state };
}

test('two undos restore handover then human edits, refs and index', (t) => {
  const { target, cwd, git, source, user, ignored, state } = sample(t);
  const handover = state();

  saveHandover(target, ['local.db']);
  assert.deepEqual(state(), handover);
  git('add', 'src');
  git('commit', '-qm', 'feat(project): add a change');
  git('tag', '-f', 'original');
  git('branch', 'feat/new');
  writeFileSync(source, 'edited by user\n');
  chmodSync(source, 0o640);
  writeFileSync(user, 'after\n');
  writeFileSync(ignored, 'db after\n');
  writeFileSync(join(cwd, 'new.txt'), 'new');
  const later = state();

  undo(target);
  assert.deepEqual(state(), handover);
  assert.equal(existsSync(join(cwd, 'new.txt')), false);
  undo(target);
  assert.deepEqual(state(), later);
  assert.equal(readFileSync(join(cwd, 'new.txt'), 'utf8'), 'new');
  assert.match(git('for-each-ref', 'refs/yapus'), /working-tree/);
});

test('two undos restore an absent index then the later staged index and its mode', (t) => {
  const { target, git, source } = sample(t);
  const { index } = location(target);

  rmSync(index);
  saveHandover(target, []);
  assert.equal(existsSync(index), false);

  writeFileSync(source, 'later\n');
  git('add', 'src');
  chmodSync(index, 0o640);
  const later = readFileSync(index);

  undo(target);
  assert.equal(existsSync(index), false);
  assert.equal(readFileSync(source, 'utf8'), 'unstaged\n');

  undo(target);
  assert.deepEqual(readFileSync(index), later);
  assert.equal(statSync(index).mode & 0o777, 0o640);
  assert.equal(readFileSync(source, 'utf8'), 'later\n');
});

test('keeps the index backup private and restores its bytes, mode and modification time', (t) => {
  const { target } = sample(t);
  const { index } = location(target);
  const modified = new Date('2026-01-01T00:00:00Z');

  chmodSync(index, 0o640);
  utimesSync(index, modified, modified);
  const before = readFileSync(index);
  const folder = saveHandover(target, []);

  assert.deepEqual(readFileSync(index), before);
  assert.equal(statSync(index).mode & 0o777, 0o640);
  assert.equal(statSync(join(folder, 'index')).mode & 0o777, 0o600);
  const touched = new Date('2026-01-02T00:00:00Z');

  utimesSync(join(folder, 'index'), touched, touched);
  rmSync(index);
  undo(target);

  assert.deepEqual(readFileSync(index), before);
  assert.equal(statSync(index).mode & 0o777, 0o640);
  assert.equal(statSync(index).mtimeMs, modified.getTime());
  undo(target);
  assert.equal(existsSync(index), false);
});

test('rejects a changed or removed mode under the original protected ref', (t) => {
  const { target, source } = sample(t);
  const path = join(saveHandover(target, []), 'manifest.json');
  const manifest = { ...readRecord(path) };

  writeFileSync(source, 'keep\n');
  writeRecord(path, { ...manifest, indexMode: 0o666 });
  assert.throws(() => undo(target), /index/i);
  Reflect.deleteProperty(manifest, 'indexMode');
  writeRecord(path, manifest);
  assert.throws(() => undo(target), /index/i);
  assert.equal(readFileSync(source, 'utf8'), 'keep\n');
});

test('rejects changed or missing timestamps in a sealed receipt', (t) => {
  const { target, source, state } = sample(t);
  const path = join(saveHandover(target, []), 'manifest.json');
  const manifest = { ...readRecord(path) };

  writeFileSync(source, 'keep\n');
  const before = state();

  writeRecord(path, { ...manifest, indexMtime: 1 });
  assert.throws(() => undo(target), /index/i);
  Reflect.deleteProperty(manifest, 'indexMtime');
  writeRecord(path, manifest);
  assert.throws(() => undo(target), /index/i);
  assert.deepEqual(state(), before);
});

test('rejects invalid index modes before restoring any edits', (t) => {
  const { target, source } = sample(t);
  const path = join(saveHandover(target, []), 'manifest.json');
  const manifest = readRecord(path);

  writeFileSync(source, 'keep\n');
  writeRecord(path, { ...manifest, indexMode: '0600' });
  assert.throws(() => undo(target), /index/u);
  writeRecord(path, { ...manifest, indexMode: 0o1000 });
  assert.throws(() => undo(target), /index/u);
  writeRecord(path, { ...manifest, indexMode: 1.5 });
  assert.throws(() => undo(target), /index/u);
  assert.equal(readFileSync(source, 'utf8'), 'keep\n');
});

function legacy(target: Target): string {
  const { root, directory, index, repository } = location(target);
  const bytes = readFileSync(index);
  const id = randomUUID();
  const folder = join(directory, id);

  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'index'), bytes, { mode: 0o600 });
  const saved = recordRestorePoint(root, `refs/yapus/afk/codex/${ id }`);
  const refs = writeRestorePoint(folder, saved);

  assert.equal(runGit(['show', '--no-patch', '--format=%B', saved.index], root).trim(),
    'afk restore point: index');
  writeRecord(join(folder, 'manifest.json'), {
    format: 1, root, repository, files: [], modes: [], refs: hashText(readFileSync(refs, 'utf8')),
    index: createHash('sha256').update(bytes).digest('hex'),
  });
  writeRecord(join(directory, 'restore.json'), { format: 1, root, repository, target: id });

  return folder;
}

test('an original format-1 checkpoint restores its index as private', (t) => {
  const { target, git } = sample(t);
  const { index } = location(target);
  const bytes = readFileSync(index);

  legacy(target);
  rmSync(index);
  git('config', 'i18n.logOutputEncoding', 'UTF-16');
  undo(target);
  assert.deepEqual(readFileSync(index), bytes);
  assert.equal(statSync(index).mode & 0o777, 0o600);
});

test('restores an original split checkpoint while the historical base exists', (t) => {
  const { target, git, source } = sample(t);
  const { index } = location(target);

  git('update-index', '--split-index');
  const before = readFileSync(index);

  legacy(target);
  git('update-index', '--no-split-index');
  writeFileSync(source, 'later\n');
  undo(target);
  assert.deepEqual(readFileSync(index), before);
  assert.equal(readFileSync(source, 'utf8'), 'unstaged\n');
  undo(target);
  assert.equal(readFileSync(source, 'utf8'), 'later\n');
});

test('an expired legacy split base stops undo without changing later edits', (t) => {
  const { target, git, source, state } = sample(t);

  git('update-index', '--split-index');
  const shared = git('rev-parse', '--path-format=absolute', '--shared-index-path').trim();

  legacy(target);
  git('update-index', '--no-split-index');
  rmSync(shared, { force: true });
  writeFileSync(source, 'keep\n');
  const before = state();

  assert.throws(() => undo(target), /index/i);
  assert.deepEqual(state(), before);
});

function replaceIndex(folder: string, bytes: Buffer): void {
  const manifest = join(folder, 'manifest.json');
  const index = createHash('sha256').update(bytes).digest('hex');

  writeFileSync(join(folder, 'index'), bytes);
  writeRecord(manifest, { ...readRecord(manifest), index });
}

test('reads a digest sealed with numeric timestamps for a split index', (t) => {
  const { target, git, source } = sample(t);
  const { root, directory, index, repository } = location(target);

  git('update-index', '--split-index');
  const shared = git('rev-parse', '--path-format=absolute', '--shared-index-path').trim();
  const bytes = readFileSync(index);
  const base = readFileSync(shared);
  const id = randomUUID();
  const folder = join(directory, id);
  const stamp = {
    index: createHash('sha256').update(bytes).digest('hex'),
    indexMode: 0o640, indexMtime: 1735776000000,
    sharedName: basename(shared), sharedMode: 0o600, sharedMtime: 1735776001000,
    sharedHash: createHash('sha256').update(base).digest('hex'),
  };

  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'index'), bytes, { mode: 0o600 });
  writeFileSync(join(folder, 'shared-index'), base, { mode: 0o600 });
  const digest = hashText(JSON.stringify([stamp, [], []]));
  const point = recordRestorePoint(root, `refs/yapus/afk/codex/${ id }`, digest);
  const refs = writeRestorePoint(folder, point);

  writeRecord(join(folder, 'manifest.json'), {
    format: 1, root, repository, files: [], modes: [], refs: hashText(readFileSync(refs, 'utf8')),
    ...stamp,
  });
  writeRecord(join(directory, 'restore.json'), { format: 1, root, repository, target: id });
  git('update-index', '--no-split-index');
  rmSync(shared, { force: true });
  writeFileSync(source, 'later\n');
  undo(target);
  assert.deepEqual(readFileSync(index), bytes);
  assert.deepEqual(readFileSync(shared), base);
  assert.equal(statSync(index).mtimeMs, 1735776000000);
  assert.equal(statSync(shared).mtimeMs, 1735776001000);
  undo(target);
  assert.equal(readFileSync(source, 'utf8'), 'later\n');
});

test('rejects duplicate mode records before restoring a legacy working tree', (t) => {
  const { target, source, state } = sample(t);
  const path = join(legacy(target), 'manifest.json');
  const mode = { path: 'src/words.ts', mode: 0o640 };

  writeRecord(path, { ...readRecord(path), modes: [mode, { ...mode, mode: 0o600 }] });
  writeFileSync(source, 'keep\n');
  const before = state();

  assert.throws(() => undo(target), /mode/i);
  assert.deepEqual(state(), before);
});

test('restores a symlink represented by a regular file with core.symlinks disabled', (t) => {
  const { target, git, cwd, source } = sample(t);
  const link = join(cwd, 'pointer');

  symlinkSync('src/words.ts', link);
  git('add', 'pointer');
  rmSync(link);
  git('config', 'core.symlinks', 'false');
  git('checkout-index', 'pointer');
  assert.equal(statSync(link).isFile(), true);
  chmodSync(link, 0o640);
  saveHandover(target, []);
  writeFileSync(source, 'later\n');
  writeFileSync(link, 'elsewhere');
  undo(target);
  assert.equal(statSync(link).mode & 0o777, 0o640);
  assert.equal(readFileSync(link, 'utf8'), 'src/words.ts');
  assert.equal(readFileSync(source, 'utf8'), 'unstaged\n');
  undo(target);
  assert.equal(readFileSync(link, 'utf8'), 'elsewhere');
  assert.equal(readFileSync(source, 'utf8'), 'later\n');
});

test('a mode for an absent file cannot trigger a partial restore', (t) => {
  const { target, source, state } = sample(t);
  const path = join(legacy(target), 'manifest.json');

  writeRecord(path, { ...readRecord(path), modes: [{ path: 'missing.md', mode: 0o640 }] });
  writeFileSync(source, 'keep\n');
  const before = state();

  assert.throws(() => undo(target), /mode/i);
  assert.deepEqual(state(), before);
});

test('binds saved worktree modes to the retained receipt', (t) => {
  const { target, source, state } = sample(t);
  const path = join(saveHandover(target, []), 'manifest.json');

  writeRecord(path, { ...readRecord(path), modes: [{ path: 'src/words.ts', mode: 0o640 }] });
  writeFileSync(source, 'keep\n');
  const before = state();

  assert.throws(() => undo(target), /mode|index/i);
  assert.deepEqual(state(), before);
});

function sealIndex(bytes: Buffer, format: string): void {
  const { length } = createHash(format).digest();
  const body = bytes.subarray(0, -length);

  createHash(format).update(body).digest().copy(bytes, body.length);
}

test('refuses unreadable index bytes even when the manifest digest matches', (t) => {
  const { target, source, state } = sample(t);
  const folder = saveHandover(target, []);

  writeFileSync(source, 'keep\n');
  const before = state();

  replaceIndex(folder, Buffer.from('damaged'));
  assert.throws(() => undo(target), /index/i);
  assert.deepEqual(state(), before);
});

test('refuses a well-formed index for a different staged tree', (t) => {
  const { target, source, git, state } = sample(t);
  const folder = legacy(target);

  writeFileSync(source, 'another stage\n');
  git('add', 'src');
  const before = state();

  replaceIndex(folder, readFileSync(location(target).index));
  assert.throws(() => undo(target), /index/i);
  assert.deepEqual(state(), before);
});

test('refuses a damaged Git checksum even if the file digest matches', (t) => {
  const { target, source, state } = sample(t);
  const folder = legacy(target);
  const bytes = readFileSync(join(folder, 'index'));

  writeFileSync(source, 'keep\n');
  const before = state();

  bytes.writeUInt8(bytes.readUInt8(bytes.length - 1) ^ 1, bytes.length - 1);
  replaceIndex(folder, bytes);
  assert.throws(() => undo(target), /checksum/i);
  assert.deepEqual(state(), before);
});

function staleSubtree(t: TestContext) {
  const { cwd, env } = makeLab(t);
  const target = { cwd, env, id: 'subtree' };
  const { index } = location(target);
  const source = join(cwd, 'src/words.ts');
  const original = readFileSync(source);
  const git = (...args: string[]) => runGit(args, cwd).trim();
  const tree = git('write-tree');
  const subtree = Buffer.from(git('rev-parse', `${ tree }:src`), 'hex');
  const bytes = readFileSync(index);
  const offset = bytes.indexOf(subtree);

  // Keep the real root and staged entries. Only the cached child names a valid
  // but older tree with the same path. An unrelated edit invalidates the root.
  writeFileSync(join(cwd, 'other.txt'), 'different contents\n');
  const blob = git('hash-object', '-w', 'other.txt');
  const other = execFileSync('git', ['mktree'], {
    cwd, env, input: `100644 blob ${ blob }\twords.ts\n`, encoding: 'utf8', timeout: 5000,
  }).trim();

  assert.ok(offset > 0);
  Buffer.from(other, 'hex').copy(bytes, offset);
  sealIndex(bytes, git('rev-parse', '--show-object-format'));
  writeFileSync(index, bytes);
  const newer = new Date(statSync(source).mtimeMs + 5000);

  utimesSync(index, newer, newer);

  return { target, source, original, index, bytes, git, subtree };
}

// Add a vanished child to an otherwise valid cache. The live tree cannot
// enumerate it. Its name need not be representable as a UTF-8 path.
function extraChild(index: Buffer, tree: Buffer, name: Buffer): Buffer {
  const at = index.indexOf('TREE');
  const start = at + 8;
  const size = index.readUInt32BE(at + 4);
  const header = Buffer.from(index.subarray(0, start));
  const entries = Buffer.from(index.subarray(start, start + size));
  const extra = Buffer.concat([name, Buffer.from('\0' + '1 0\n'), tree]);

  assert.equal(entries.subarray(0, 5).toString('utf8'), '\0' + '1 1\n');
  entries.write('2', 3);
  header.writeUInt32BE(size + extra.length, at + 4);

  return Buffer.concat([header, entries, extra, index.subarray(start + size)]);
}

for (const name of [Buffer.from('removed'), Buffer.alloc(7, 255)]) {
  test(`undo removes an untracked cache-tree child named ${ name.toString('hex') }`, (t) => {
    const { cwd, env } = makeLab(t);
    const target = { cwd, env, id: 'extra' };
    const index = join(cwd, '.git/index');
    const git = (...args: string[]) => runGit(args, cwd).trim();
    const tree = git('write-tree');
    const bytes = extraChild(readFileSync(index), Buffer.from(tree, 'hex'), name);

    sealIndex(bytes, git('rev-parse', '--show-object-format'));
    writeFileSync(index, bytes);
    const folder = saveHandover(target, []);

    writeFileSync(join(cwd, 'src/words.ts'), 'changed\n');
    git('add', 'src');
    undo(target);
    assert.deepEqual(readFileSync(join(folder, 'index')), bytes);
    assert.equal(readFileSync(index).includes(name), false);
    assert.equal(git('write-tree'), tree);
    undo(target);
    assert.equal(git('show', ':src/words.ts'), 'changed');
  });
}

test('recovers a stale split cache without replacing the protected original', (t) => {
  const { cwd, env } = makeLab(t);
  const target = { cwd, env, id: 'stale-split' };
  const index = join(cwd, '.git/index');
  const git = (...args: string[]) => runGit(args, cwd).trim();

  git('update-index', '--split-index');
  const tree = git('write-tree');
  const bytes = extraChild(readFileSync(index), Buffer.from(tree, 'hex'), Buffer.from('removed'));

  sealIndex(bytes, git('rev-parse', '--show-object-format'));
  writeFileSync(index, bytes);
  const folder = saveHandover(target, []);

  git('update-index', '--no-split-index');
  writeFileSync(join(cwd, 'src/words.ts'), 'later\n');
  git('add', 'src');
  undo(target);
  assert.deepEqual(readFileSync(join(folder, 'index')), bytes);
  assert.ok(existsSync(join(folder, 'shared-index')));
  assert.equal(git('write-tree'), tree);
  assert.equal(readFileSync(index).includes('removed'), false);
  assert.match(git('show', ':src/words.ts'), /firstLetters/);
  undo(target);
  assert.equal(git('show', ':src/words.ts'), 'later');
});

test('a stale subtree cannot supply the staged files in a shared restore point', (t) => {
  const { target, git, subtree, index } = staleSubtree(t);

  git('add', 'other.txt');
  const before = readFileSync(index);
  const point = recordRestorePoint(target.cwd, 'refs/yapus/test/staged');

  assert.equal(git('rev-parse', `${ point.index }:src`), subtree.toString('hex'));
  assert.deepEqual(readFileSync(index), before);
});

test('ordinary Git writes the recorded entries after undo with a stale sibling', (t) => {
  const { target, git, source, subtree } = staleSubtree(t);

  git('add', 'other.txt');
  const folder = saveHandover(target, []);
  const { index } = readRecord(join(folder, 'refs.json'));

  assert.equal(git('rev-parse', `${ String(index) }:src`), subtree.toString('hex'));
  writeFileSync(source, 'later\n');
  git('add', 'src');
  undo(target);
  assert.equal(git('show', ':other.txt'), 'different contents');
  assert.match(git('show', ':src/words.ts'), /firstLetters/);
  assert.equal(git('write-tree'), git('rev-parse', `${ String(index) }^{tree}`));
  undo(target);
  assert.equal(git('show', ':src/words.ts'), 'later');
});

test('a stale subtree at capture cannot supply the working files on undo', (t) => {
  const { target, source, original, bytes, git, subtree } = staleSubtree(t);
  const folder = saveHandover(target, []);
  const { workingTree } = readRecord(join(folder, 'refs.json'));

  assert.equal(git('rev-parse', `${ String(workingTree) }:src`), subtree.toString('hex'));
  writeFileSync(source, 'later\n');
  git('add', 'src');
  undo(target);
  assert.deepEqual(readFileSync(source), original);
  assert.deepEqual(readFileSync(join(folder, 'index')), bytes);
  assert.equal(git('write-tree', '--prefix=src/'), subtree.toString('hex'));
  git('add', 'other.txt');
  assert.equal(git('rev-parse', `${ git('write-tree') }:src`), subtree.toString('hex'));
  undo(target);
  assert.equal(readFileSync(source, 'utf8'), 'later\n');
});

test('captures actual staged entries even when the cached root disagrees', (t) => {
  const { target, source, git } = sample(t);
  const { index } = location(target);

  git('write-tree');
  const bytes = readFileSync(index);
  const original = Buffer.from(git('rev-parse', ':src/words.ts').trim(), 'hex');
  const offset = bytes.indexOf(original);

  assert.ok(offset > 0);
  writeFileSync(source, 'another stage\n');
  const replacement = Buffer.from(git('hash-object', '-w', 'src/words.ts').trim(), 'hex');

  replacement.copy(bytes, offset);
  sealIndex(bytes, git('rev-parse', '--show-object-format').trim());
  writeFileSync(index, bytes);
  const folder = saveHandover(target, []);
  const stored = readRecord(join(folder, 'refs.json'));

  assert.equal(git('show', `${ String(stored.index) }:src/words.ts`), 'another stage\n');
  assert.deepEqual(readFileSync(index), bytes);
  writeFileSync(source, 'later\n');
  git('add', 'src');
  undo(target);
  assert.deepEqual(readFileSync(join(folder, 'index')), bytes);
  assert.equal(git('show', ':src/words.ts'), 'another stage\n');
  const expected = git('rev-parse', `${ String(stored.index) }^{tree}`).trim();

  assert.equal(git('write-tree').trim(), expected);
  undo(target);
  assert.equal(git('show', ':src/words.ts'), 'later\n');
});

test('checks staged entries even when the cached tree still matches', (t) => {
  const { target, source, git, state } = sample(t);

  git('config', 'index.skipHash', 'false');
  git('write-tree');
  const folder = legacy(target);
  const bytes = readFileSync(join(folder, 'index'));
  const original = Buffer.from(git('rev-parse', ':src/words.ts'), 'hex');

  writeFileSync(source, 'another stage\n');
  git('add', 'src');
  const before = state();
  const replacement = Buffer.from(git('rev-parse', ':src/words.ts'), 'hex');
  const offset = bytes.indexOf(original);

  assert.ok(offset > 0);
  replacement.copy(bytes, offset);
  sealIndex(bytes, git('rev-parse', '--show-object-format').trim());
  replaceIndex(folder, bytes);
  assert.throws(() => undo(target), /staged entries/i);
  assert.deepEqual(state(), before);
});

test('rejects a missing cache-tree object before Git can silently rebuild it', (t) => {
  const { target, source, git, state } = sample(t);
  const tree = Buffer.from(git('write-tree').trim(), 'hex');
  const folder = saveHandover(target, []);
  const bytes = readFileSync(join(folder, 'index'));
  const offset = bytes.indexOf(tree);

  assert.ok(offset > 0);
  bytes.fill(17, offset, offset + tree.length);
  sealIndex(bytes, git('rev-parse', '--show-object-format').trim());
  replaceIndex(folder, bytes);
  writeFileSync(source, 'keep\n');
  const before = state();

  assert.throws(() => undo(target), /index|cache-tree/i);
  assert.deepEqual(state(), before);
});

test('rejects another existing tree in a cached subtree after a matching rehash', (t) => {
  const { target, source, git, state } = sample(t);
  const tree = git('write-tree').trim();
  const subtree = Buffer.from(git('rev-parse', `${ tree }:src`).trim(), 'hex');
  const folder = saveHandover(target, []);
  const bytes = readFileSync(join(folder, 'index'));
  const offset = bytes.indexOf(subtree);

  assert.ok(offset > 0);
  Buffer.from(tree, 'hex').copy(bytes, offset);
  sealIndex(bytes, git('rev-parse', '--show-object-format').trim());
  replaceIndex(folder, bytes);
  writeFileSync(source, 'keep\n');
  const before = state();

  assert.throws(() => undo(target), /index/i);
  assert.deepEqual(state(), before);
});

for (const format of ['sha1', 'sha256']) {
  test(`two undos preserve intent-to-add in a ${ format } repository`, (t) => {
    const lab = makeLab(t);
    const cwd = join(lab.root, format);
    const git = (...args: string[]) => runGit(args, cwd);
    const target = { cwd, id: 'intent', env: lab.env };
    const index = join(cwd, '.git/index');
    const draft = join(cwd, 'draft.txt');

    runGit(['init', '--quiet', `--object-format=${ format }`, cwd], lab.root);
    git('config', 'user.name', 'Lab');
    git('config', 'user.email', 'test@example.invalid');
    git('commit', '--allow-empty', '-qm', 'initial');
    writeFileSync(draft, 'first\n');
    git('add', '-N', 'draft.txt');
    const before = readFileSync(index);

    saveHandover(target, []);
    writeFileSync(draft, 'second\n');
    git('add', 'draft.txt');
    const later = readFileSync(index);

    undo(target);
    assert.deepEqual(readFileSync(index), before);
    assert.equal(readFileSync(draft, 'utf8'), 'first\n');
    undo(target);
    assert.deepEqual(readFileSync(index), later);
    assert.equal(readFileSync(draft, 'utf8'), 'second\n');
  });
}

test('reads the original index when a replacement changes its message and tree', (t) => {
  const { target, git, source } = sample(t);
  const folder = saveHandover(target, []);
  const { index } = readRecord(join(folder, 'refs.json'));

  assert.ok(typeof index === 'string');
  const alternate = git('commit-tree', 'HEAD^{tree}', '-p', 'HEAD', '-m', 'other').trim();

  git('replace', index, alternate);
  writeFileSync(source, 'keep\n');
  undo(target);
  assert.equal(readFileSync(source, 'utf8'), 'unstaged\n');
  assert.equal(git('show', ':src/words.ts'), 'staged\n');
  undo(target);
  assert.equal(readFileSync(source, 'utf8'), 'keep\n');
  assert.equal(git('rev-parse', `refs/replace/${ index }`).trim(), alternate);
});

test('uses the retained message even if git log displays another encoding', (t) => {
  const { target, git, source } = sample(t);

  saveHandover(target, []);
  writeFileSync(source, 'keep\n');
  git('config', 'i18n.logOutputEncoding', 'UTF-16');
  undo(target);
  assert.equal(readFileSync(source, 'utf8'), 'unstaged\n');
  undo(target);
  assert.equal(readFileSync(source, 'utf8'), 'keep\n');
});

test('restores a Git index written with index.skipHash', (t) => {
  const { target, git, source } = sample(t);
  const { index } = location(target);

  git('config', 'index.skipHash', 'true');
  git('update-index', '--force-write-index');
  const before = readFileSync(index);
  const { length } = Buffer.from(git('rev-parse', 'HEAD').trim(), 'hex');

  assert.deepEqual(before.subarray(-length), Buffer.alloc(length));
  saveHandover(target, []);
  writeFileSync(source, 'new stage\n');
  git('add', 'src');
  undo(target);
  assert.deepEqual(readFileSync(index), before);
});

test('rejects a symlink to the original index backup before restoring edits', (t) => {
  const { target, source } = sample(t);
  const backup = join(saveHandover(target, []), 'index');
  const moved = `${ backup }.moved`;

  renameSync(backup, moved);
  symlinkSync(moved, backup);
  writeFileSync(source, 'keep\n');

  assert.throws(() => undo(target), /index/u);
  assert.equal(readFileSync(source, 'utf8'), 'keep\n');
});

test('rejects an unexpected backup for an absent index before restoring edits', (t) => {
  const { target, source } = sample(t);
  const { index } = location(target);

  rmSync(index);
  const folder = saveHandover(target, []);

  writeFileSync(join(folder, 'index'), 'unexpected');
  writeFileSync(source, 'keep\n');

  assert.throws(() => undo(target), /index/u);
  assert.equal(readFileSync(source, 'utf8'), 'keep\n');
});

for (const part of ['index', 'workingTree']) {
  test(`a missing ${ part } blob blocks undo before moving refs or restoring files`, (t) => {
    const { target, git, cwd, source, state } = sample(t);

    git('write-tree');
    const folder = saveHandover(target, []);
    const commit = readRecord(join(folder, 'refs.json'))[part];

    assert.equal(typeof commit, 'string');
    const blob = git('rev-parse', `${ String(commit) }:src/words.ts`).trim();

    writeFileSync(source, 'later commit\n');
    git('add', 'src');
    git('commit', '-qm', 'test(project): add a later change');
    writeFileSync(source, 'latest edit\n');
    const before = state();

    assert.match(blob, /^[0-9a-f]{40,64}$/);
    rmSync(join(cwd, '.git/objects', blob.slice(0, 2), blob.slice(2)));
    assert.throws(() => undo(target), /missing|object/i);
    assert.deepEqual(state(), before);
  });

  test(`a corrupt ${ part } blob stops restoration before moving refs`, (t) => {
    const { target, git, cwd, source, state } = sample(t);

    git('write-tree');
    const folder = saveHandover(target, []);
    const commit = readRecord(join(folder, 'refs.json'))[part];
    const blob = git('rev-parse', `${ String(commit) }:src/words.ts`).trim();

    assert.match(blob, /^[0-9a-f]{40,64}$/);
    const path = join(cwd, '.git/objects', blob.slice(0, 2), blob.slice(2));

    writeFileSync(source, 'later commit\n');
    git('add', 'src');
    git('commit', '-qm', 'test(project): add a later change');
    writeFileSync(source, 'latest edit\n');
    const before = state();

    rmSync(path);
    writeFileSync(path, 'corrupt');
    assert.throws(() => undo(target), /object/i);
    assert.deepEqual(state(), before);
  });
}

test('a missing backup or the wrong worktree leaves a later edit intact', (t) => {
  const { target, linked, source, state } = sample(t);
  const path = saveHandover(target, ['local.db']);

  writeFileSync(source, 'do not lose\n');
  const before = state();

  assert.throws(() => undo({ ...target, cwd: linked }), /worktree/);
  const [backup] = readdirSync(join(path, 'copies'));

  assert.ok(backup !== undefined);
  rmSync(join(path, 'copies', backup));
  assert.throws(() => undo(target));
  assert.deepEqual(state(), before);
});

test('rejects an unfinished Git operation or outside backup before recording any refs', (t) => {
  const { target, cwd, git } = sample(t);

  assert.throws(() => saveHandover(target, ['../outside']));
  writeFileSync(join(cwd, '.git/MERGE_HEAD'), 'in progress');
  assert.throws(() => saveHandover(target, []), /operation/);
  assert.equal(git('for-each-ref', 'refs/yapus'), '');
});

test('resumes an interrupted restore with a protected snapshot of intervening edits', (t) => {
  const { target, source, state } = sample(t);
  const original = state();

  saveHandover(target, ['local.db']);
  writeFileSync(source, 'before undo\n');
  const later = state();
  const where = location(target);
  const pending = capturePoint(where, ['local.db']);
  const marker = join(where.directory, 'restore.json');

  writeRecord(marker, { ...readRecord(marker), pending: pending.id });
  writeFileSync(source, 'between attempts\n');
  undo(target);
  assert.deepEqual(state(), original);

  const recovery = readdirSync(where.directory).find((file) => file.startsWith('recovery-'));

  assert.ok(recovery !== undefined);
  const next = readRecord(join(where.directory, recovery));

  assert.equal(next.interrupted, pending.id);
  assert.ok(existsSync(join(where.directory, String(next.protected), 'manifest.json')));
  undo(target);
  assert.deepEqual(state(), later);
});
