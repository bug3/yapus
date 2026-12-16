import assert from 'node:assert/strict';
import {
  chmodSync, existsSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { location } from '../../../hooks/codex/autonomia/undo/location.ts';
import { capturePoint } from '../../../hooks/codex/autonomia/undo/point.ts';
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
