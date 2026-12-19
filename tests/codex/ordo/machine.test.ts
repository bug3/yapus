import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { readPluginVersion } from '../../../hooks/shared/read-plugin-version.ts';
import { setup } from './setup.ts';

test('Codex followed by Claude shares one installed hook directory', (t) => {
  const { cli, home, claude, git, env } = setup(t);

  const install = cli('machine');

  assert.equal(install.status, 0, install.stderr);
  assert.equal(existsSync(join(home, '.claude')), false);
  const first = git('config', '--global', 'core.hooksPath');

  assert.equal(first, join(home, '.yapus/ordo/hooks/git'));
  assert.equal(claude().status, 0);
  assert.equal(git('config', '--global', 'core.hooksPath'), first);
  assert.equal(existsSync(join(env.CLAUDE_CONFIG_DIR ?? '', 'rules/yapus/ordo/typescript.md')),
    true);
  assert.equal(existsSync(join(home, '.claude/rules')), false);
  assert.equal(existsSync(join(home, '.claude/yapus/ordo/hooks')), false);
  assert.equal(cli('upgrade').status, 0);
  assert.equal(claude('upgrade').status, 0);
});

test('Claude followed by Codex preserves the existing directory', (t) => {
  const { cli, home, claude, git, env } = setup(t);

  assert.equal(claude().status, 0);
  assert.equal(existsSync(join(env.CLAUDE_CONFIG_DIR ?? '', 'rules/yapus/ordo/typescript.md')),
    true);
  assert.equal(existsSync(join(home, '.claude/rules')), false);
  assert.equal(cli('machine').status, 0);
  assert.equal(git('config', '--global', 'core.hooksPath'),
    join(home, '.claude/yapus/ordo/hooks/git'));
  assert.equal(existsSync(join(home, '.yapus/ordo/hooks')), false);
});

test('a foreign hook path refuses both installers without writing anything', (t) => {
  const { cli, home, claude, git } = setup(t);

  git('config', '--global', 'core.hooksPath', '/other');
  assert.equal(cli('machine').status, 2);
  assert.equal(claude().status, 2);
  assert.equal(git('config', '--global', 'core.hooksPath'), '/other');
  assert.equal(existsSync(join(home, '.claude')), false);
  assert.equal(existsSync(join(home, '.yapus')), false);
});

test('forwards each commit once and attributes only active callers', (t) => {
  const { cli, home, git, agent, cwd, activate } = setup(t);
  const hook = join(cwd, '.git/hooks/commit-msg');
  const log = join(cwd, '.git/forward-count');
  const message = 'test(hooks): add the sample';
  const commit = ['commit', '--allow-empty', '-qm', message];

  writeFileSync(hook, `#!/bin/sh\nprintf x >> "${ log }"\n`, { mode: 0o755 });
  assert.equal(cli('machine').status, 0);
  git(...commit);
  assert.doesNotMatch(git('log', '-1', '--format=%B'), /Assisted-by/);
  assert.equal(agent({ CODEX_THREAD_ID: 'unknown' }, ...commit).status, 0);
  assert.doesNotMatch(git('log', '-1', '--format=%B'), /Assisted-by/);
  assert.equal(agent({ CLAUDECODE: '1' }, ...commit).status, 0);
  assert.match(git('log', '-1', '--format=%B'), /Assisted-by: Claude Code/);
  const env = activate();

  assert.equal(agent(env, ...commit).status, 0);
  assert.equal(agent(env, 'commit', '--amend', '--allow-empty', '--no-edit').status, 0);
  const body = git('log', '-1', '--format=%B');

  assert.equal(body.match(/Assisted-by: Codex/g)?.length, 1);
  assert.equal(body.match(/Co-authored-by: yapus/g)?.length, 1);
  assert.equal(readFileSync(log, 'utf8'), 'xxxxx');
  assert.notEqual(agent(env, 'branch', 'broken-branch').status, 0);
  assert.equal(agent(env, 'branch', 'feat/valid').status, 0);
  assert.notEqual(agent(env, 'commit', '--allow-empty', '-m', 'bad').status, 0);
  assert.equal(cli('exclude').status, 0);
  assert.equal(agent(env, 'commit', '--allow-empty', '-m', 'bad').status, 0);
  assert.equal(git('log', '-1', '--format=%B'), 'bad');
  assert.equal(readFileSync(log, 'utf8'), 'xxxxxx');
  assert.equal(existsSync(join(home, '.claude')), false);
  assert.equal(cli('include').status, 0);
  assert.notEqual(agent(env, 'commit', '--allow-empty', '-m', 'bad').status, 0);
});

test('an interrupted install is refused with what it left and how to go on', (t) => {
  const { cli, home, root } = setup(t);
  const lock = join(root, 'gitconfig.lock');
  const left = join(home, '.yapus/ordo/hooks');
  const stamp = join(home, '.yapus/ordo/version');

  writeFileSync(lock, '');
  assert.equal(cli('machine').status, 2);
  rmSync(lock);
  const refusal = cli('machine');

  assert.equal(refusal.status, 2);
  assert.equal(refusal.stderr, `Ordo setup failed. Unstamped hook directory ${ left }. `
    + `An installation stopped before writing ${ stamp }. `
    + 'Remove the directory, then install again\n');
  assert.equal(existsSync(stamp), false);
  rmSync(left, { recursive: true });
  assert.equal(cli('machine').status, 0);
  assert.equal(existsSync(stamp), true);
});

test('an install beside a Claude hook copy without a stamp is refused', (t) => {
  const { cli, home, root, claude, git } = setup(t);
  const lock = join(root, 'gitconfig.lock');
  const left = join(home, '.claude/yapus/ordo/hooks');
  const stamp = join(home, '.claude/yapus/ordo/version');

  writeFileSync(lock, '');
  assert.equal(claude().status, 2);
  rmSync(lock);
  assert.equal(existsSync(join(left, 'git/commit-msg')), true);
  const refusal = cli('machine');

  assert.equal(refusal.status, 2);
  assert.equal(refusal.stderr, `Ordo setup failed. Unstamped hook directory ${ left }. `
    + `A Claude Code installation stopped before writing ${ stamp }. `
    + 'Finish it there or remove the directory, then install again\n');
  assert.equal(existsSync(join(home, '.yapus')), false);
  assert.equal(existsSync(join(root, 'gitconfig')), false);
  rmSync(left, { recursive: true });
  assert.equal(cli('machine').status, 0);
  assert.equal(git('config', '--global', 'core.hooksPath'), join(home, '.yapus/ordo/hooks/git'));
});

test('an older package refuses to upgrade or install over newer hooks', (t) => {
  const { cli, home } = setup(t);
  const stamp = join(home, '.yapus/ordo/version');
  const newer = join(home, '.yapus/ordo/hooks/git/newer');

  assert.equal(cli('machine').status, 0);
  writeFileSync(stamp, '99.0.0');
  writeFileSync(newer, 'x');
  const upgrade = cli('upgrade');

  assert.equal(upgrade.status, 2);
  assert.match(
    upgrade.stderr,
    /Ordo 99\.0\.0 hooks at \S+ are newer than this package's \S+\. Update the package first\n$/,
  );
  assert.equal(cli('machine').stderr, upgrade.stderr);
  assert.equal(readFileSync(stamp, 'utf8'), '99.0.0');
  assert.equal(existsSync(newer), true);
});

test('upgrade writes its hooks and version over an older stamp', (t) => {
  const { cli, home, plugin } = setup(t);
  const stamp = join(home, '.yapus/ordo/version');
  const older = join(home, '.yapus/ordo/hooks/git/older');

  assert.equal(cli('machine').status, 0);
  writeFileSync(stamp, '0.0.1');
  writeFileSync(older, 'x');
  assert.equal(cli('upgrade').status, 0);
  assert.equal(readFileSync(stamp, 'utf8'), readPluginVersion(plugin));
  assert.equal(existsSync(older), false);
});
