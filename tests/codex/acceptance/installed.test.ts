import assert from 'node:assert/strict';
import { test } from 'node:test';
import { managePlugins } from '../../../hooks/codex/package/manage-plugins.ts';
import { resolvePlugins } from '../../../hooks/codex/package/resolve-plugins.ts';
import { openServer } from '../../../hooks/codex/transport/open-server.ts';
import { isRecord } from '../../../hooks/shared/is-record.ts';
import { installedSurface } from '../fixtures/installed-surface.ts';
import { installYapus } from '../fixtures/install-yapus.ts';
import { live, makeLab } from '../fixtures/make-lab.ts';

test('the client discovers five hook owners, the skills and the independent trust boundary',
  live, async (t) => {
    const lab = makeLab(t);

    installYapus(lab);
    const surface = await installedSurface(lab);

    assert.equal(surface.owners.length, 5);
    assert.equal(surface.hooks, 29);
    assert.ok(surface.skills.includes('ordo:machine'));
    assert.ok(surface.skills.includes('memento:handoff'));
    assert.ok(surface.skills.includes('orchestra:agent-limit'));
    assert.ok(surface.skills.includes('contextus:deep-dive'));
    assert.ok(surface.skills.includes('autonomia:afk'));
    assert.deepEqual(surface.trust, ['untrusted']);
    assert.equal(surface.skills.length, 19);
    assert.deepEqual(surface.errors, []);
    assert.deepEqual(surface.warnings, []);
  });

test('the client takes each autonomia event\'s own timeout from its hooks.json', live,
  async (t) => {
    const lab = makeLab(t);

    installYapus(lab, 'autonomia');
    const server = await openServer(lab);

    try {
      const { data } = await server.call('hooks/list', { cwds: [lab.cwd] });
      const hooks = (Array.isArray(data) ? data : []).filter(isRecord).flatMap((entry) =>
        Array.isArray(entry.hooks) ? entry.hooks.filter(isRecord) : [])
        .filter((hook) => hook.pluginId === 'autonomia@yapus');

      assert.deepEqual(Object.fromEntries(hooks.map((hook) =>
        [String(hook.eventName), hook.timeoutSec])), {
        preToolUse: 60, permissionRequest: 60, stop: 3600, userPromptSubmit: 120,
        sessionStart: 30, sessionEnd: 3,
      });
    } finally {
      server.close();
      await server.stopped;
    }
  });

for (const name of ['ordo', 'memento', 'orchestra', 'contextus', 'autonomia']) {
  test(`a fresh Codex installation of ${ name } has exactly the requested owners`, live,
    async (t) => {
      const lab = makeLab(t);
      const directory = installYapus(lab, name);
      const surface = await installedSurface(lab);
      const expected = resolvePlugins(name).sort();

      assert.deepEqual(surface.owners, expected.map((owner) => `${ owner }@yapus`));
      assert.deepEqual(surface.trust, ['untrusted']);
      assert.deepEqual(surface.warnings, []);
      assert.deepEqual(surface.errors, []);
      const skills = new Set(surface.skills.map((skill) => skill.split(':')[0]));

      assert.deepEqual([...skills].sort(), expected);
      assert.equal(new Set(surface.skills).size, surface.skills.length);
      t.diagnostic(JSON.stringify({ name, owners: surface.owners, hooks: surface.hooks,
        skills: surface.skills.length, trust: surface.trust }));
      managePlugins(lab, { action: 'remove', name, directory });
      const after = await installedSurface(lab);

      assert.deepEqual(after.owners,
        surface.owners.filter((owner) => owner !== `${ name }@yapus`));
      assert.deepEqual(after.skills,
        surface.skills.filter((skill) => !skill.startsWith(`${ name }:`)));
    });
}
