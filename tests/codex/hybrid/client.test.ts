import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HYBRID } from '../../../hooks/shared/settings/hybrid/read-hybrid.ts';
import { writeSetting } from '../../../hooks/shared/settings/write-setting.ts';
import { installYapus } from '../fixtures/install-yapus.ts';
import { live } from '../fixtures/make-lab.ts';
import { runScenario } from '../fixtures/run-scenario.ts';
import { toolReplies } from '../fixtures/tool-replies.ts';
import { fixture } from './fixture.ts';

const NAMESPACE = 'mcp__yapus_orchestra';

test('Codex starts and reads a Claude task through the installed Orchestra server', live,
  async (t) => {
    const lab = fixture(t);

    writeSetting(lab.target, HYBRID, { choice: 'on', isGlobal: true });
    const probe = await runScenario(lab, ({ messages }) => {
      const reply = toolReplies(messages.at(-1) ?? '[]').at(-1);

      if (messages.length === 1) {
        return { namespace: NAMESPACE, name: 'start', args: {
          role: 'claude', use: 'blind-tests', paths: ['src/words.ts'], criteria: 'Find edge cases',
        } };
      }

      return reply?.state === 'reserved' || reply?.state === 'running'
        ? { namespace: NAMESPACE, name: 'result', args: { id: reply.id } }
        : 'finish';
    }, { install: () => installYapus(lab, 'orchestra') });
    const last = probe.messages.at(-1) ?? '[]';

    assert.partialDeepStrictEqual(toolReplies(last).at(-1), {
      role: 'claude', use: 'blind-tests', verdict: 'DONE', text: 'evidence',
    }, last.slice(-1100));
    assert.equal(lab.calls().length, 2);
  });
