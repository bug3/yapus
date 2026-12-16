import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { plugin } from '../../../hooks/codex/package/resolve-plugins.ts';
import { installYapus } from '../fixtures/install-yapus.ts';
import { live, makeLab } from '../fixtures/make-lab.ts';
import { runScenario } from '../fixtures/run-scenario.ts';

test('Codex reaches the commit hook as the registered thread', live, async (t) => {
  const lab = makeLab(t);
  const file = join(lab.cwd, 'subject');
  const base = join(lab.codex, 'plugins/cache/yapus/ordo', plugin('ordo').version);

  writeFileSync(file, 'test(hooks): add a fixture\n');

  const probe = await runScenario(lab, [
    { name: 'exec_command', args: { cmd: 'git hook run commit-msg -- subject' } }, 'finish',
  ], { install() {
    installYapus(lab, 'ordo');
    execFileSync(process.execPath, [join(base, 'hooks/ordo/portable/main.ts'), 'machine'], {
      cwd: lab.cwd, env: lab.env, timeout: 10000,
    });
  } });

  const first = probe.messages[0] ?? '';

  assert.match(first, /ordo:machine|ordo\/.*skills\/machine/);
  assert.match(readFileSync(file, 'utf8'), /Assisted-by: Codex/, probe.log.slice(-900));
});
