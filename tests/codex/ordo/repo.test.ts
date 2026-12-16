import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { setup } from './setup.ts';

const SETUP = '.claude/yapus/ordo';

test('installs TypeScript at the existing Claude path and preserves wrappers on upgrade', (t) => {
  const { cli, git, cwd } = setup(t);
  const install = cli('repo', 'typescript');

  assert.equal(install.status, 0, install.stderr);
  assert.match(readFileSync(join(cwd, 'tsconfig.json'), 'utf8'), /\.claude\/yapus\/ordo\//);
  assert.match(readFileSync(join(cwd, 'package.json'), 'utf8'), /check-names\.sh/);
  assert.match(readFileSync(join(cwd, '.github/workflows/yapus.yml'), 'utf8'), /npm/);
  assert.equal(existsSync(join(cwd, '.config/yapus')), false);
  const wrapper = join(cwd, 'eslint.config.ts');
  const scopes = join(cwd, SETUP, 'scopes.json');

  writeFileSync(wrapper, 'export default [];\n');
  writeFileSync(scopes, '["custom"]\n');
  git('add', '.');
  git('commit', '-qm', 'test(project): add custom scopes');
  assert.equal(cli('repo').status, 0);
  assert.equal(readFileSync(wrapper, 'utf8'), 'export default [];\n');
  assert.equal(readFileSync(scopes, 'utf8'), '["custom"]\n');
  const owned = join(cwd, SETUP, 'check-names.sh');

  writeFileSync(owned, 'local change');
  assert.equal(cli('repo').status, 2);
  assert.equal(readFileSync(owned, 'utf8'), 'local change');
});

test('installs the Go workflow and refuses a language switch', (t) => {
  const { cli, git, cwd } = setup(t);

  writeFileSync(join(cwd, 'go.mod'), 'module example.com/demo\n');
  git('add', 'go.mod');
  git('commit', '-qm', 'test(project): add go module');
  const install = cli('repo', 'go');

  assert.equal(install.status, 0, install.stderr);
  assert.equal(existsSync(join(cwd, '.golangci.yml')), true);
  assert.match(readFileSync(join(cwd, '.github/workflows/yapus.yml'), 'utf8'),
    /\.claude\/yapus\/ordo\/check-names\.sh/);
  assert.equal(cli('repo', 'typescript').status, 2);
  git('add', '.');
  git('commit', '-qm', 'test(project): add go setup');
  assert.equal(cli('repo').status, 0);
  assert.equal(existsSync(join(cwd, 'package.json')), false);
});
