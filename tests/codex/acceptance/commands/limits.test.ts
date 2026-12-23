import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { plugin } from '../../../../hooks/codex/package/resolve-plugins.ts';
import { LIMIT } from '../../../../hooks/shared/settings/read-limit.ts';
import { getSettingPath } from '../../../../hooks/shared/settings/resolve-setting.ts';
import { installYapus } from '../../fixtures/install-yapus.ts';
import { live, makeLab } from '../../fixtures/make-lab.ts';
import { runScenario } from '../../fixtures/run-scenario.ts';
import { codexStateRoot } from '../../../../hooks/shared/store/layout/machine-store.ts';
import { action } from './action.ts';

test('only a typed limit request may raise the current allowance', live, async (t) => {
  const lab = makeLab(t);
  const probe = await runScenario(lab, [
    action(lab, 'orchestra', 'agent-limit 1'),
    action(lab, 'orchestra', 'agent-limit 90'),
    'finish',
  ], {
    install: installYapus, prompt: '$orchestra:agent-limit 1', store: 'writable',
  });
  const session = /"thread_id":"([^"]+)"/.exec(probe.log)?.[1];

  assert.ok(session !== undefined);
  const target = getSettingPath(codexStateRoot(lab.env), LIMIT, session);

  assert.equal(readFileSync(target, 'utf8'), '1\n');
  assert.match(probe.messages.at(-1) ?? '', /explicit user request/);
});

test('a selected Orchestra skill binds the limit only to this session and value', live,
  async (t) => {
    const lab = makeLab(t);
    const path = join(lab.codex, 'plugins/cache/yapus/orchestra', plugin('orchestra').version,
      'skills/agent-limit/SKILL.md');
    const prompt = `[$orchestra:agent-limit](${ path }) 120`;
    const probe = await runScenario(lab, [
      action(lab, 'orchestra', 'agent-limit 120 --global'),
      action(lab, 'orchestra', 'agent-limit 121'),
      action(lab, 'orchestra', 'agent-limit 120'),
      action(lab, 'orchestra', 'agent-limit 120'),
      'finish',
    ], { install: installYapus, prompt, store: 'writable' });
    const session = /"thread_id":"([^"]+)"/.exec(probe.log)?.[1];

    assert.ok(session !== undefined);
    const directory = codexStateRoot(lab.env);

    assert.equal(existsSync(getSettingPath(directory, LIMIT)), false);
    assert.equal(readFileSync(getSettingPath(directory, LIMIT, session), 'utf8'), '120\n');
    const replies = probe.messages.at(-1) ?? '';
    const exits = Array.from(replies.matchAll(/Process exited with code (\d+)/g), (m) => m[1]);

    assert.deepEqual(exits, ['2', '2', '0', '2']);
    assert.equal(replies.match(/explicit user request/g)?.length, 3);
  });
