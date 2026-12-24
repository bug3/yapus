import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { getStaleRefusal } from '../../../hooks/codex/orchestra/jobs/get-stale-refusal.ts';
import { askClaude } from '../../../hooks/codex/orchestra/hybrid/ask-claude.ts';
import { hybridStatus } from '../../../hooks/codex/orchestra/hybrid/hybrid-status.ts';
import { reserve, settle, snapshot } from '../../../hooks/codex/orchestra/jobs/ledger.ts';
import { sources } from '../../../hooks/codex/orchestra/roles/sources.ts';
import { LIMIT } from '../../../hooks/shared/settings/read-limit.ts';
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

test('a launch is stored before sending and restored if sending is refused', (t) => {
  const { directory } = fixture(t);
  const { id } = reserve(directory, {
    role: 'claude', call: 'a', generation: 1, limit: 1, capacity: 1, tree: '',
  });

  assert.throws(() => settle(directory, id, {
    generation: 1, state: 'running', sent: true, transmit() {
      assert.equal(snapshot(directory).jobs[0]?.sent, true);

      throw new Error('switch off');
    },
  }), /switch off/);
  assert.equal(snapshot(directory).jobs[0]?.state, 'reserved');
});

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
  const hook = {
    root: lab.root, runtime: lab.root, home: lab.root, plugin: 'orchestra', version: '1',
    dependencies: [], initial: lab.cwd, session: lab.target.sessionId, env: lab.env,
    event: 'PreToolUse', input: { tool_name: 'apply_patch', tool_input: { command },
      tool_use_id: 'apply', cwd: lab.cwd },
  };

  assert.match(String(getStaleRefusal(hook)), /changed/);
  const paths = [path, 'other.ts'];
  const { id } = reserve(lab.directory, {
    role: 'builder', call: 'new', generation: 1, limit: 2, capacity: 1, paths,
    tree: sources(lab.cwd, paths, true).tree,
  });

  settle(lab.directory, id, {
    generation: 1, state: 'completed', verdict: 'PROPOSAL', text: command,
  });
  assert.equal(getStaleRefusal(hook), undefined);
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
  writeSetting(lab.target, LIMIT, { choice: 2, isGlobal: false });
  const status = await hybridStatus(lab.directory, lab.target.sessionId, lab.env);

  assert.equal(status.ready, false);
  assert.match(field(status, 'reason'), /launch limit/);
});

test('a Claude task that passes its time limit ends and says so', async (t) => {
  const lab = fixture(t);
  const place = { cwd: lab.root, env: lab.env, signal: new AbortController().signal };

  writeFileSync(join(lab.root, 'slow'), '');
  await assert.rejects(askClaude(place, { use: 'companion', input: '{}', started(send) {
    send();
  } }, 1500), { message: 'Claude did not finish within 1.5 seconds' });
  assert.equal(existsSync(join(lab.root, 'finished')), false);
});

test('a long Claude answer is cut at the return cap and kept whole in a file', async (t) => {
  const lab = fixture(t);
  const whole = `${ 'a'.repeat(12000) }the rest`;

  lab.enable();
  lab.answer(whole);
  const { text, shortened } = await lab.result(await lab.start('companion'));
  const [, file = ''] = /^a{12000}\n\nCut at 12000 characters\. The whole answer is in (.+)$/
    .exec(String(text)) ?? [];

  assert.equal(shortened, true);
  assert.equal(readFileSync(file, 'utf8'), whole);
});

test('Codex starts and reads a Claude task through the installed Orchestra server', live,
  async (t) => {
    const lab = fixture(t);

    lab.env.CLAUDE_CONFIG_DIR = join(lab.root, 'work-login');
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
    assert.partialDeepStrictEqual(lab.recorded().env, {
      CLAUDE_CONFIG_DIR: lab.env.CLAUDE_CONFIG_DIR,
    });
  });
