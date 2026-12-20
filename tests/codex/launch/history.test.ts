import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { snapshot } from '../../../hooks/codex/orchestra/jobs/ledger.ts';
import { openServer } from '../../../hooks/codex/transport/open-server.ts';
import type { Fields } from '../../../hooks/shared/files/read-record.ts';
import { isRecord } from '../../../hooks/shared/is-record.ts';
import { codexRuntime } from '../../../hooks/shared/store/layout/machine-store.ts';
import { installYapus } from '../fixtures/install-yapus.ts';
import { live, makeLab } from '../fixtures/make-lab.ts';
import { runScenario } from '../fixtures/run-scenario.ts';
import type { Probe, Step } from '../fixtures/start-provider.ts';
import { toolReplies } from '../fixtures/tool-replies.ts';

const NAMESPACE = 'mcp__yapus_orchestra';
const READERS = [
  { path: 'src/words.ts', criteria: 'Identify the words export', value: 'firstLetters' },
  { path: 'src/count.ts', criteria: 'Identify the count initializer', value: 'seven' },
];

function readers({ messages }: Probe): Step {
  const input = messages.at(-1) ?? '[]';

  if (messages.length === 1) {
    return { batch: READERS.map(({ criteria, path }) => ({
      namespace: NAMESPACE, name: 'start', args: { role: 'reader', criteria, paths: [path] },
    })) };
  }

  if (!input.includes('fixture-task')) {
    const reader = READERS.find(({ criteria }) => input.includes(criteria));

    return reader === undefined ? 'finish'
      : { text: `DONE\n${ reader.path }:1 ${ reader.value }` };
  }

  const jobs = new Map(toolReplies(input).map((reply) => [reply.id, reply.state]));
  const batch = [...jobs].flatMap(([id, state]) => state === 'reserved' || state === 'running'
    ? [{ namespace: NAMESPACE, name: 'result', args: { id } }] : []);

  return batch.length === 0 ? 'finish' : { batch };
}

function records(entries: unknown): Fields[] {
  assert.ok(Array.isArray(entries) && entries.every(isRecord));

  return entries;
}

test('a fresh client can open both named workers after their directories are gone',
  live, async (t) => {
    const lab = makeLab(t);

    writeFileSync(join(lab.cwd, 'src/count.ts'), 'export const count = 7;\n');
    const probe = await runScenario(lab, readers, {
      install: () => installYapus(lab, 'orchestra'),
    });
    const parent = /"thread_id":"([^"]+)"/.exec(probe.log)?.[1];

    assert.ok(parent !== undefined);
    const directory = join(codexRuntime(lab.env, parent), 'orchestra');
    const { jobs } = snapshot(directory);

    assert.equal(jobs.length, 2, probe.log.slice(-1000));
    assert.equal(new Set(jobs.map((job) => job.thread)).size, 2);
    const server = await openServer(lab);

    try {
      const listed = records((await server.call('thread/list', {})).data);

      for (const { path, criteria, value } of READERS) {
        const job = jobs.find((row) => row.paths?.[0] === path);

        assert.ok(job?.thread !== undefined && job.selection !== undefined, JSON.stringify(job));
        assert.equal(job.verdict, 'DONE');
        const threadId = job.thread;
        const { model, effort } = job.selection;
        const name = `Yapus reader ${ job.id.slice(0, 8) } · ${ model } · ${ effort } · done`;
        const matches = listed.filter((row) => row.id === threadId || row.name === name);
        const [thread] = matches;

        assert.equal(matches.length, 1);
        assert.ok(thread !== undefined && typeof thread.cwd === 'string');
        assert.equal(existsSync(thread.cwd), false);
        assert.equal(thread.id, threadId);
        assert.equal(thread.name, name);
        assert.equal(thread.ephemeral, false);
        assert.ok(thread.parentThreadId === null && thread.forkedFromId === null);
        const turns = await server.call('thread/turns/list', { threadId, itemsView: 'full' });
        const items = records(turns.data).flatMap(({ items: entries }) => records(entries));
        const inputs = items.filter((item) => item.type === 'userMessage')
          .flatMap((item) => records(item.content)).map((item) => item.text);
        const text = readFileSync(join(lab.cwd, path), 'utf8');

        const sources = JSON.stringify([{ path, text }]);
        const answers = items.filter((item) => item.type === 'agentMessage');

        assert.deepEqual(inputs, [JSON.stringify({ criteria, sources })]);
        assert.deepEqual(answers.map((item) => item.text), [`DONE\n${ path }:1 ${ value }`]);
      }
    } finally {
      server.close();
      await server.stopped;
    }
  });
