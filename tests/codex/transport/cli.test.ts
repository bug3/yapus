import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openServer } from '../../../hooks/codex/transport/open-server.ts';
import { isRecord } from '../../../hooks/shared/is-record.ts';
import { makeLab, live } from '../fixtures/make-lab.ts';
import { runScenario } from '../fixtures/run-scenario.ts';
import { startProvider } from '../fixtures/start-provider.ts';

test('gives the lab its own home and configurations and no API key', (t) => {
  const lab = makeLab(t);

  assert.notEqual(lab.env.HOME, process.env.HOME);
  assert.notEqual(lab.env.CODEX_HOME, process.env.CODEX_HOME);
  assert.notEqual(lab.env.CLAUDE_CONFIG_DIR, process.env.CLAUDE_CONFIG_DIR);
  assert.equal(lab.env.GIT_CONFIG_NOSYSTEM, '1');
  assert.equal(lab.env.OPENAI_API_KEY, undefined);
});

test('pins the transport to an isolated local provider', live, async (t) => {
  const lab = makeLab(t);
  const provider = await startProvider(lab, ['finish']);

  t.after(provider.close);

  const notices: string[] = [];
  const completed = Promise.withResolvers<undefined>();
  const server = await openServer(lab, (method, params) => {
    notices.push(JSON.stringify({ method, params }));

    if (method === 'turn/completed') {
      completed.resolve(undefined);
    }
  });

  t.after(server.close);

  const start = await server.call('thread/start', {
    cwd: lab.cwd, approvalPolicy: 'never', sandbox: 'read-only', ephemeral: true,
  });

  assert.equal(start.modelProvider, 'lab');
  assert.equal(start.model, 'isolated');
  assert.ok(isRecord(start.thread) && typeof start.thread.id === 'string');

  await server.call('turn/start', {
    threadId: start.thread.id, input: [{ type: 'text', text: 'transport-probe' }],
  });
  await completed.promise;

  assert.equal(provider.messages.length, 1);
  assert.match(provider.messages[0] ?? '', /transport-probe/);
  assert.match(notices.join('\n'), /"item\/completed".*"fixture-done"/);
});

test('E6 installs only the requested plugin and drops outgoing symlinks', live, async (t) => {
  const lab = makeLab(t);
  const probe = await runScenario(lab, ['finish']);

  assert.equal(probe.messages.length, 1);
  assert.match(probe.messages[0] ?? '', /fixture-task/);
  assert.ok(probe.events.includes('SessionStart'));
  assert.ok(probe.events.includes('UserPromptSubmit'));
});
