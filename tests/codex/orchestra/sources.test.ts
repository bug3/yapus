import assert from 'node:assert/strict';
import {
  mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { sources } from '../../../hooks/codex/orchestra/roles/sources.ts';
import { validPath } from '../../../hooks/codex/session/valid-path.ts';

function project(t: TestContext): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'yapus-sources-')));

  t.after(() => {
    rmSync(root, { recursive: true, force: true });
  });
  const cwd = join(root, 'project');

  mkdirSync(join(cwd, 'src'), { recursive: true });

  return cwd;
}

test('stops Git metadata paths in any letter case', (t) => {
  const cwd = project(t);

  mkdirSync(join(cwd, '.GIT'));
  writeFileSync(join(cwd, '.GIT', 'config'), '[core]\n');

  assert.equal(validPath('.git/index'), false);
  assert.equal(validPath('.GIT/index'), false);
  assert.equal(validPath('src/.Git/config'), false);
  assert.equal(validPath('.github/workflows/test.yml'), true);
  assert.equal(validPath('src/.gitignore'), true);
  assert.throws(() => sources(cwd, ['.GIT/config']), /relative file paths/);
});

test('refuses a missing source below a symlinked directory or a file', (t) => {
  const cwd = project(t);
  const outside = join(dirname(cwd), 'outside');

  mkdirSync(join(outside, 'deep'), { recursive: true });
  symlinkSync(outside, join(cwd, 'linked'));
  symlinkSync(join(outside, 'gone'), join(cwd, 'gone'));
  writeFileSync(join(cwd, 'src', 'a.ts'), 'export {};\n');

  assert.deepEqual(sources(cwd, ['src/deep/new.ts'], true).files,
    [{ path: 'src/deep/new.ts', missing: true }]);
  assert.throws(() => sources(cwd, ['linked/new.ts'], true), /regular project files/);
  assert.throws(() => sources(cwd, ['linked/deep/new.ts'], true), /regular project files/);
  assert.throws(() => sources(cwd, ['gone/new.ts'], true), /regular project files/);
  assert.throws(() => sources(cwd, ['src/a.ts/new.ts'], true), /regular project files/);
});

test('refuses a dangling symlink at a missing source', (t) => {
  const cwd = project(t);

  symlinkSync(join(dirname(cwd), 'outside.ts'), join(cwd, 'src', 'new.ts'));

  assert.deepEqual(sources(cwd, ['src/other.ts'], true).files,
    [{ path: 'src/other.ts', missing: true }]);
  assert.throws(() => sources(cwd, ['src/new.ts'], true), /regular project files/);
});
