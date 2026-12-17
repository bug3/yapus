import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openServer } from '../../../hooks/codex/transport/open-server.ts';
import { isRecord } from '../../../hooks/shared/is-record.ts';
import { live, makeLab } from '../fixtures/make-lab.ts';
import { runScenario } from '../fixtures/run-scenario.ts';

test('E13 reads one local history without loading it or starting a turn', live, async (t) => {
  const lab = makeLab(t);

  await runScenario(lab, ['read', 'patch', 'finish'], { control: true });

  const server = await openServer(lab);

  t.after(server.close); // Also close before the temporary directory is removed.

  const list = await server.call('thread/list', { cwd: lab.cwd, sourceKinds: ['exec'] });
  const other = await server.call('thread/list', { cwd: lab.root, sourceKinds: ['exec'] });

  assert.deepEqual(other.data, []);
  assert.ok(Array.isArray(list.data) && list.data.length === 1 && isRecord(list.data[0]));

  const threadId: unknown = list.data[0].id;
  const read = await server.call('thread/read', { threadId, includeTurns: false });
  const turns = await server.call('thread/turns/list', { threadId, itemsView: 'full' });
  const loaded = await server.call('thread/loaded/list', {});

  assert.ok(isRecord(read.thread) && read.thread.cwd === lab.cwd);
  assert.match(JSON.stringify(turns), /fixture-task/);
  assert.match(JSON.stringify(turns), /commandExecution/);
  assert.match(JSON.stringify(turns), /fileChange/);
  server.close();
  await server.stopped;
  assert.deepEqual(loaded.data, []);
});
