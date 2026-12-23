import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { getStaleRefusal } from '../../../hooks/codex/orchestra/jobs/get-stale-refusal.ts';
import { hashText } from '../../../hooks/shared/files/hash-text.ts';
import { field } from '../../../hooks/shared/files/read-record.ts';
import { writeRecord } from '../../../hooks/shared/files/write-record.ts';
import { HYBRID } from '../../../hooks/shared/settings/hybrid/read-hybrid.ts';
import { writeSetting } from '../../../hooks/shared/settings/write-setting.ts';
import { installYapus } from '../fixtures/install-yapus.ts';
import { live } from '../fixtures/make-lab.ts';
import { runScenario } from '../fixtures/run-scenario.ts';
import { toolReplies } from '../fixtures/tool-replies.ts';
import { fixture } from './fixture.ts';

const NAMESPACE = 'mcp__yapus_orchestra';

test('a mixed patch retains the protection of a Claude file addition', async (t) => {
  const lab = fixture(t);
  const path = 'new.ts';

  lab.enable();
  lab.answer(JSON.stringify({ files: [{ path, text: 'proposed\n' }] }));
  const answer = await lab.result(await lab.start('hands', { paths: [path] }));

  assert.match(field(lab.recorded(), 'stdin'), /Build the change/);
  const command = field(answer, 'text').replace('*** End Patch',
    '*** Add File: other.ts\n+other\n*** End Patch');

  writeFileSync(join(lab.cwd, path), 'later\n');
  assert.match(String(getStaleRefusal({
    root: lab.root, runtime: lab.root, home: lab.root, plugin: 'orchestra', version: '1',
    dependencies: [], initial: lab.cwd, session: lab.target.sessionId, env: lab.env,
    event: 'PreToolUse', input: { tool_name: 'apply_patch', tool_input: { command },
      tool_use_id: 'apply', cwd: lab.cwd },
  })), /changed/);
});

test('a hunt and a web search transmit their respective instructions', async (t) => {
  const lab = fixture(t);
  const criteria = 'What is Node?';
  const id = `dive-${ 'b'.repeat(64) }`;

  lab.enable();
  writeFileSync(join(lab.cwd, 'src/words.ts'), 'change\n');
  await lab.result(await lab.start('bug-hunt'));
  assert.match(field(lab.recorded(), 'stdin'), /Find reproducible defects/);
  writeRecord(join(lab.root, 'contextus', id, 'state.json'), {
    id, state: 'running', publicQuestions: [hashText(JSON.stringify([lab.cwd, criteria]))],
  });
  await lab.result(await lab.start('deep-dive', { criteria }, 'search'));
  assert.match(field(lab.recorded(), 'stdin'), /Search public sources/);
});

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
