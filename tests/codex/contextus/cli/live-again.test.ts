import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { diveStore } from '../../../../hooks/codex/contextus/research/dive-store.ts';
import { researchProof } from '../../../../hooks/codex/contextus/research/research-proof.ts';
import { scope } from '../../../../hooks/codex/contextus/research/scope.ts';
import { plugin } from '../../../../hooks/codex/package/resolve-plugins.ts';
import { hashText } from '../../../../hooks/shared/files/hash-text.ts';
import { codexKeys, runtimeRoot } from '../../../../hooks/shared/store/layout/machine-store.ts';
import { installYapus } from '../../fixtures/install-yapus.ts';
import { live, makeLab } from '../../fixtures/make-lab.ts';
import { runScenario } from '../../fixtures/run-scenario.ts';
import { toolReplies } from '../../fixtures/tool-replies.ts';
import { NAMESPACE, PLAN, QUESTIONS, script } from './script.ts';

for (const previous of ['completed', 'old id', 'legacy settings', 'different role settings']) {
  test(`no relaunch for earlier research under ${ previous }`, live, async (t) => {
    const lab = makeLab(t);
    const args = { plan: PLAN, questions: QUESTIONS };
    const { id } = scope(lab.cwd, args);
    const sessions = runtimeRoot(lab.env.HOME ?? '', codexKeys(lab.env));
    let file = '';
    let saved = '';
    let prior = '';

    mkdirSync(join(lab.cwd, '.yapus/plans', PLAN), { recursive: true });
    const probe = await runScenario(lab, ({ messages }) => {
      if (messages.length > 1) {
        return 'finish';
      }

      const session = readdirSync(sessions)[0] ?? '';
      const where = { initial: lab.cwd, env: lab.env, session };
      const proof = researchProof(where, PLAN, QUESTIONS.map((question) => question.paths));
      const settings = [id, proof, 'isolated', 'medium'];
      const roles = [{ model: 'other', effort: 'low' }, { model: 'isolated', effort: 'medium' }];
      const old = hashText(JSON.stringify(previous.endsWith('settings')
        ? [...settings, ...roles] : settings));

      prior = `dive-${ old }`;
      const directory = diveStore(join(sessions, session), prior);

      mkdirSync(join(directory, 'stages'), { recursive: true });
      file = join(directory, 'state.json');
      saved = JSON.stringify({
        state: previous === 'completed' ? previous : 'failed', proof,
        scope: previous === 'different role settings' ? id : undefined,
        findings: [], counts: { supported: 0 },
      });
      writeFileSync(file, saved);

      if (previous !== 'completed') {
        writeFileSync(join(directory, 'stages/prior.json'), '{"status":"pending"}');
      }

      return { name: 'dive', namespace: NAMESPACE, args };
    }, { install: () => installYapus(lab, 'contextus') });
    const response = toolReplies(probe.messages.at(-1) ?? '[]').at(-1);

    assert.equal(response?.state, previous === 'completed' ? previous : 'unknown');
    assert.equal(response.id, prior);
    assert.equal(readFileSync(file, 'utf8'), saved);
    assert.equal(probe.messages.length, 2);
  });
}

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
