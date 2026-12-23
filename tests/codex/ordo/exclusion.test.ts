import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { execWithInput } from '../../../hooks/shared/spawn/spawn-with-input.ts';
import { setup } from './setup.ts';

test('excludes linked worktrees from rules, dashes, gh and Git and restores all four', (t) => {
  const { cli, git, agent, activate, root, plugin, env } = setup(t);
  const linked = join(root, 'linked');

  git('worktree', 'add', '-qb', 'feat/linked', linked);

  const run = (name: string, tool: string, command: string) => {
    const directory = join(plugin, '..', name);

    return execWithInput(process.execPath, [join(directory, 'hooks/codex', name, 'main.ts')], {
      cwd: linked, env: { ...env, PLUGIN_ROOT: directory }, encoding: 'utf8', timeout: 10000,
      input: JSON.stringify({
        hook_event_name: 'PreToolUse', cwd: linked, session_id: 'linked', tool_name: tool,
        tool_input: { command },
      }),
    });
  };
  const gh = () => run('orchestra', 'Bash', 'gh pr create');
  const read = () => run('ordo', 'Bash', 'cat src/words.ts');
  const dash = () => run('ordo', 'apply_patch',
    '*** Begin Patch\n*** Add File: a.md\n+bad\u2014\n*** End Patch');

  assert.equal(cli('machine').status, 0);
  const codex = activate();

  assert.match(gh(), /"deny"/);
  assert.match(read(), /TS-3/);
  assert.match(dash(), /2014/);
  assert.equal(cli('exclude').status, 0);
  assert.equal(gh(), '');
  assert.equal(read(), '');
  assert.equal(dash(), '');
  assert.equal(agent(codex, '-C', linked, 'branch', 'relaxed').status, 0);
  assert.equal(cli('include').status, 0);
  assert.match(gh(), /"deny"/);
  assert.match(read(), /TS-3/);
  assert.match(dash(), /2014/);
  assert.notEqual(agent(codex, '-C', linked, 'branch', 'invalid').status, 0);
});

test('keeps Claude rule exclusions when both clients are installed', (t) => {
  const { cli, claude, cwd } = setup(t);

  assert.equal(claude().status, 0);
  assert.equal(cli('machine').status, 0);
  assert.equal(cli('exclude').status, 0);
  assert.match(readFileSync(join(cwd, '.claude/settings.local.json'), 'utf8'), /claudeMdExcludes/);
  assert.equal(cli('include').status, 0);
});
