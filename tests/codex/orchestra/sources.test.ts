import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
