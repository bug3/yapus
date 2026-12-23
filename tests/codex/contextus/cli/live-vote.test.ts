import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { plugin } from '../../../../hooks/codex/package/resolve-plugins.ts';
import { installYapus } from '../../fixtures/install-yapus.ts';
import { live, makeLab } from '../../fixtures/make-lab.ts';
import { runScenario } from '../../fixtures/run-scenario.ts';
import { toolReplies } from '../../fixtures/tool-replies.ts';
import { PLAN, script } from './script.ts';

test('one clarification per conflicting vote stays in the original verifier', live, async (t) => {
  const lab = makeLab(t);
  const folder = join(lab.cwd, '.yapus/plans', PLAN);
  const root = join(lab.codex, 'plugins/cache/yapus/contextus', plugin('contextus').version);
  const mixed = 'Shown: name\nNot shown: claim\nVerdict: supported';
  const reply = (evidence: string) => ({ text: JSON.stringify({ evidence }) });
  const ids: string[] = [];

  mkdirSync(folder, { recursive: true });
  const probe = await runScenario(lab, (current, thread) => {
    const last = current.messages.at(-1) ?? '';

    if (!last.includes('Verify only this claim')) {
      return script(current, root);
    }

    ids.push(thread);

    if (!last.includes('The evidence reports a missing fact')) {
      return reply(mixed);
    }

    if (last.includes('What is the export?')) {
      return reply('Shown: src/words.ts:2 return words;\nVerdict: supported');
    }

    return last.includes('What is the result?')
      ? reply('Not shown: source contradicts claim\nVerdict: unsupported') : reply(mixed);
  }, { install: () => installYapus(lab, 'contextus') });
  const response = toolReplies(probe.messages.at(-1) ?? '[]').at(-1);

  assert.equal(response?.state, 'completed', probe.log.slice(-900));
  assert.equal(response.launches, 7);
  assert.equal(response.clarifications, 3);
  assert.deepEqual(response.counts, { supported: 1, unsupported: 1, unverified: 1 });
  const [a, b, c] = new Set(ids);

  assert.ok(!ids.includes(''));
  assert.deepEqual(ids, [a, a, b, b, c, c]);
});
