import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { openServer } from '../../../hooks/codex/transport/open-server.ts';
import { isRecord } from '../../../hooks/shared/is-record.ts';
import { live, makeLab } from '../fixtures/make-lab.ts';
import { startProvider } from '../fixtures/start-provider.ts';

test('E10 starts fresh threads with separate permissions and history', live, async (t) => {
  const lab = makeLab(t);
  const provider = await startProvider(lab, ['patch', 'finish', 'write', 'finish']);

  t.after(provider.close);

  let done = Promise.withResolvers<undefined>();
  const server = await openServer(lab, (method) => {
    if (method === 'turn/completed') {
      done.resolve(undefined);
    }
  });

  t.after(server.close);

  async function turn(sandbox: string, text: string): Promise<string> {
    const start = await server.call('thread/start', {
      cwd: lab.cwd, approvalPolicy: 'never', sandbox, ephemeral: true,
      config: { features: { multi_agent: false } },
    });

    assert.equal(start.modelProvider, 'lab');
    assert.equal(start.model, 'isolated');
    assert.ok(isRecord(start.thread) && typeof start.thread.id === 'string');
    assert.ok(isRecord(start.sandbox));
    assert.equal(start.sandbox.type, sandbox === 'read-only' ? 'readOnly' : 'workspaceWrite');

    const threadId = start.thread.id;

    await server.call('turn/start', { threadId, input: [{ type: 'text', text }] });
    await done.promise;
    done = Promise.withResolvers<undefined>();

    return threadId;
  }

  const writer = await turn('workspace-write', 'writer-only');
  const reader = await turn('read-only', 'review-only');

  server.close();
  await server.stopped;
  assert.notEqual(writer, reader);
  assert.deepEqual(provider.edited, [false, true, true, true]);
  assert.doesNotMatch(provider.messages.slice(2).join(''), /writer-only/);
  assert.match(provider.messages[3] ?? '', /operation not permitted|permission denied|read-only/i);
  assert.equal(existsSync(join(lab.cwd, 'unexpected')), false);
});
