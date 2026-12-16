import assert from 'node:assert/strict';
import { test } from 'node:test';
import { installedSurface } from '../fixtures/installed-surface.ts';
import { installYapus } from '../fixtures/install-yapus.ts';
import { live, makeLab } from '../fixtures/make-lab.ts';

test('the client discovers five hook owners, the skills and the independent trust boundary',
  live, async (t) => {
    const lab = makeLab(t);

    installYapus(lab);
    const surface = await installedSurface(lab);

    assert.equal(surface.owners.length, 5);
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
