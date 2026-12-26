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
        const name = `orchestra:reader ${ job.id.slice(0, 8) } · ${ model } · ${ effort } · done`;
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

const GLOBAL_MARKER = 'fixture-global-direction';

test('a reader starts without copying global instructions or tools from the parent',
  live, async (t) => {
    const lab = makeLab(t);

    writeFileSync(join(lab.cwd, 'src/count.ts'), 'export const count = 7;\n');
    writeFileSync(join(lab.codex, 'AGENTS.md'), GLOBAL_MARKER);

    const probe = await runScenario(lab, readers, {
      install: () => installYapus(lab, 'orchestra'),
    });
    const parent = /"thread_id":"([^"]+)"/.exec(probe.log)?.[1];

    assert.ok(parent !== undefined);
    assert.equal(probe.messages[0]?.includes(GLOBAL_MARKER), true);

    const { jobs } = snapshot(join(codexRuntime(lab.env, parent), 'orchestra'));

    assert.deepEqual(jobs.map((job) => job.verdict), ['DONE', 'DONE'],
      JSON.stringify(jobs.map(({ state, text }) => ({ state, text }))));

    for (const { criteria } of READERS) {
      const worker = probe.messages.findIndex((message) =>
        message.includes(criteria) && !message.includes('fixture-task'));

      assert.ok(worker > 0);
      assert.equal(probe.messages[worker]?.includes(GLOBAL_MARKER), false);
      assert.deepEqual(JSON.parse(probe.tools[worker] ?? '[]'), []);
    }
  });

const PAGE = 'https://arxiv.org/abs/1706.03762';

function researcher({ messages }: Probe): Step {
  const input = messages.at(-1) ?? '[]';

  if (messages.length === 1) {
    return { namespace: NAMESPACE, name: 'start', args: {
      role: 'web-researcher', criteria: 'Name the year the Transformer paper was published',
    } };
  }

  if (!input.includes('fixture-task')) {
    const answer = `DONE\n${ PAGE } 2017 high`;

    return { batch: [{ search: 'attention is all you need' }, { open: PAGE }, { text: answer }] };
  }

  const reply = toolReplies(input).at(-1);

  return reply?.state === 'reserved' || reply?.state === 'running'
    ? { namespace: NAMESPACE, name: 'result', args: { id: reply.id } } : 'finish';
}

test('a web researcher searches and opens a page with no shell, in a named thread',
  live, async (t) => {
    const lab = makeLab(t);
    const probe = await runScenario(lab, researcher, {
      install: () => installYapus(lab, 'orchestra'),
    });
    const reply = toolReplies(probe.messages.at(-1) ?? '[]').at(-1);

    assert.equal(reply?.verdict, 'DONE', probe.log.slice(-1000));
    const child = probe.messages.findIndex((text) => !text.includes('fixture-task'));

    assert.ok(child > 0);
    assert.match(probe.tools[child] ?? '', /"type":"web_search","external_web_access":true/);
    assert.doesNotMatch(probe.tools[child] ?? '', /exec_command|write_stdin|mcp__|spawn_agent/);
    const parent = /"thread_id":"([^"]+)"/.exec(probe.log)?.[1];

    assert.ok(parent !== undefined);
    const [job] = snapshot(join(codexRuntime(lab.env, parent), 'orchestra')).jobs;

    assert.ok(job?.thread !== undefined, JSON.stringify(job));
    assert.equal(job.text, `DONE\n${ PAGE } 2017 high`);
    const threadId = job.thread;
    const server = await openServer(lab);

    try {
      const listed = records((await server.call('thread/list', {})).data);
      const turns = await server.call('thread/turns/list', { threadId, itemsView: 'full' });
      const items = records(turns.data).flatMap(({ items: entries }) => records(entries));
      const actions = items.filter((item) => item.type === 'webSearch')
        .map((item) => records([item.action])[0]?.type);

      assert.match(String(listed.find((row) => row.id === threadId)?.name), / · done$/);
      assert.deepEqual(actions, ['search', 'openPage']);
    } finally {
      server.close();
      await server.stopped;
    }
  });
