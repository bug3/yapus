import assert from 'node:assert/strict';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { delimiter, isAbsolute, join } from 'node:path';
import { test } from 'node:test';
import { runTurn } from '../../../hooks/codex/orchestra/worker/run-turn.ts';
import { installYapus } from '../fixtures/install-yapus.ts';
import { type Lab, live, makeLab } from '../fixtures/make-lab.ts';
import { runScenario } from '../fixtures/run-scenario.ts';
import type { Probe, Step } from '../fixtures/start-provider.ts';
import { toolReplies } from '../fixtures/tool-replies.ts';

function reader({ messages }: Probe): Step {
  const body = messages.at(-1) ?? '';
  const namespace = 'mcp__yapus_orchestra';

  if (!body.includes('fixture-task')) {
    return { text: 'DONE\nsrc/words.ts:1 firstLetters' };
  }

  if (messages.length === 1) {
    return { name: 'start', namespace, args: {
      role: 'reader', paths: ['src/words.ts'], criteria: 'Identify the export',
    } };
  }

  const reply = toolReplies(body).at(-1);

  return reply?.state === 'reserved' || reply?.state === 'running'
    ? { name: 'result', namespace, args: { id: reply.id } } : 'finish';
}

function parent({ root, env, cwd, codex }: Lab) {
  return {
    profile: codex, runtime: root, initial: cwd, session: 'parent',
    call: 'call', args: {}, name: 'start', model: 'isolated', effort: 'medium',
    mode: 'read-only', plugin: root,
    env: { ...env, PATH: `${ cwd }${ delimiter }${ env.PATH ?? '' }` },
  };
}

test('a missing desktop CLI falls back to the app-server on PATH without a version probe',
  async (t) => {
    const lab = makeLab(t);
    const request = { ...parent(lab), desktopCli: join(lab.root, 'gone/codex') };

    writeFileSync(join(lab.cwd, 'codex'), [
      '#!/bin/sh', '[ "$1" = app-server ] || exit 1', 'read -r line',
      'echo \'{"id":1,"error":{"message":"PATH server reached"}}\'',
    ].join('\n'), { mode: 0o700 });

    await assert.rejects(runTurn(request, {
      selection: request, timeout: 5000, input: 'check', instructions: 'test',
      signal: new AbortController().signal, started: () => assert.fail(),
    }), /PATH server reached/);
  });

test('a slow desktop CLI cannot trigger a fallback after the worker deadline', async (t) => {
  const lab = makeLab(t);
  const request = { ...parent(lab), desktopCli: join(lab.root, 'desktop-cli') };
  const marker = join(lab.root, 'opened');

  writeFileSync(request.desktopCli, '#!/bin/sh\nread -r line\nsleep 0.3\n', { mode: 0o700 });
  writeFileSync(join(lab.cwd, 'codex'), `#!/bin/sh\ntouch "${ marker }"\n`, { mode: 0o700 });

  await assert.rejects(runTurn(request, {
    selection: request, timeout: 50, input: 'limited', instructions: 'test',
    signal: new AbortController().signal, started: () => assert.fail(),
  }), /timed out/i);
  assert.equal(existsSync(marker), false);
});

interface Search {
  readonly given?: string;
  // The session's own setting, unset when undefined.
  readonly own?: string | undefined;
}

// An app-server whose worker thread is always persistent, which acknowledges a name change
// but cannot attest to it and reads the web search it is given, or the session's own when
// started without one; it logs its arguments and each method.
function fakeServer(
  lab: Lab, log: string, { given = 'disabled', own }: Search = {},
): void {
  writeFileSync(join(lab.cwd, 'codex'), `#!${ process.execPath }
const log = ${ JSON.stringify(log) };
require('node:fs').appendFileSync(log, process.argv.slice(2).join(' ') + '\\n');
const worker = { id: 'w', sessionId: 'w', parentThreadId: null, forkedFromId: null,
  attachedToThreadId: null, ephemeral: false };
const isGiven = process.argv.some((arg) => arg.startsWith('web_search='));
const config = { model_provider: 'lab', service_tier: null,
  web_search: isGiven ? ${ JSON.stringify(given) } : ${ JSON.stringify(own) },
  mcp_servers: {}, agents: { enabled: false },
  features: {
    plugins: false, hooks: false, apps: false, multi_agent: false, multi_agent_v2: false,
    memories: false, shell_tool: false } };
require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
  const { id, method, params } = JSON.parse(line);
  const name = method === 'thread/name/set' ? ' ' + params.name : '';
  require('node:fs').appendFileSync(log, method + name + '\\n');
  const result = {
    initialize: {}, 'config/read': { config },
    'thread/read': { thread: params?.threadId === 'w' ? worker : {
      id: 'parent', cwd: ${ JSON.stringify(lab.cwd) }, model: 'isolated',
      parentThreadId: null, modelProvider: 'lab' } },
    'model/list': { data: [{ model: 'isolated',
      supportedReasoningEfforts: [{ reasoningEffort: 'medium' }] }] },
    'thread/start': { ...params, thread: worker, sandbox: { type: 'readOnly',
      networkAccess: false }, serviceTier: null, instructionSources: [] },
    'mcpServerStatus/list': { data: [], nextCursor: null },
    'thread/name/set': {}, 'turn/start': {}
  }[method];
  if (id !== undefined) console.log(JSON.stringify({ id, result }));
});
`, { mode: 0o700 });
}

test('verifies persistence and the saved title before sending any worker input', async (t) => {
  const lab = makeLab(t);
  const request = parent(lab);
  const log = join(lab.root, 'calls');
  const states: string[] = [];
  const task = {
    selection: request, title: 'orchestra:reader 12345678 · isolated · medium', timeout: 5000,
    input: 'private task', instructions: 'test', signal: new AbortController().signal,
    started: () => assert.fail(), ended: (state: string) => states.push(state),
  };

  fakeServer(lab, log);
  await assert.rejects(runTurn(request, task), /persistent worker identity or title/);
  const calls = readFileSync(log, 'utf8').split('\n');
  const named = calls.indexOf(`thread/name/set ${ task.title } · running`);

  // The thread that failed its check keeps no running title.
  assert.ok(named > 0, calls.join('\n'));
  assert.deepEqual(calls.slice(named + 1, named + 3),
    ['thread/read', `thread/name/set ${ task.title } · failed`]);
  assert.deepEqual(states, ['failed']);
  assert.ok(!calls.includes('turn/start'));

  // A caller without a title, such as a deep dive, still gets an ephemeral thread.
  writeFileSync(log, '');
  await assert.rejects(runTurn(request, {
    selection: request, timeout: 5000, input: 'private task', instructions: 'test',
    signal: task.signal, started: () => assert.fail(),
  }), /clean read-only worker/);
  assert.doesNotMatch(readFileSync(log, 'utf8'), /thread\/name\/set|turn\/start/);
});

test('requires explicit isolation before a brief with global instructions', async (t) => {
  const lab = makeLab(t);
  const request = parent(lab);
  const log = join(lab.root, 'calls');

  writeFileSync(join(lab.codex, 'AGENTS.md'), 'private-marker');
  fakeServer(lab, log);
  const cli = join(lab.cwd, 'codex');

  // A client that accepts the new option but omits its acknowledgement.
  writeFileSync(cli, readFileSync(cli, 'utf8').replace(
    '...params, thread: worker',
    '...params, isolatedDynamicTools: undefined, thread: { ...worker, ephemeral: true }',
  ));
  await assert.rejects(runTurn(request, {
    selection: request, title: 'orchestra:reader', timeout: 5000,
    input: 'private task', instructions: 'test',
    signal: new AbortController().signal, started: () => assert.fail(),
  }), /did not confirm a thread isolated/v);
  assert.doesNotMatch(readFileSync(log, 'utf8'), /turn\/start|thread\/name\/set/v);
});

test('web search cannot inherit global directions or start a turn', async (t) => {
  const lab = makeLab(t);
  const request = parent(lab);
  const log = join(lab.root, 'calls');

  writeFileSync(join(lab.codex, 'AGENTS.md'), 'personal instruction');
  fakeServer(lab, log, { given: 'live' });
  await assert.rejects(runTurn(request, {
    selection: request, timeout: 5000, input: 'private task', instructions: 'test',
    webSearch: 'live', signal: new AbortController().signal, started: () => assert.fail(),
  }), /global.*instructions/i);
  assert.equal(existsSync(log), false);
});

test('Codex counts a byte order mark alone as a global instruction source', async (t) => {
  const lab = makeLab(t);
  const request = parent(lab);
  const log = join(lab.root, 'calls');

  writeFileSync(join(lab.codex, 'AGENTS.override.md'), '\uFEFF');
  fakeServer(lab, log, { given: 'live' });
  await assert.rejects(runTurn(request, {
    selection: request, timeout: 5000, input: 'q', instructions: 'test', webSearch: 'live',
    signal: new AbortController().signal, started: () => assert.fail(),
  }), /global.*instructions/i);
  assert.equal(existsSync(log), false);
});

test('starts no worker whose web search differs from its role', async (t) => {
  const lab = makeLab(t);
  const request = parent(lab);
  const log = join(lab.root, 'calls');
  const task = {
    selection: request, timeout: 5000, input: 'q', instructions: 'test',
    signal: new AbortController().signal, started: () => assert.fail(),
  };

  // A reader takes the default, disabled.
  for (const [given, role] of [['live', {}], ['cached', { webSearch: 'disabled' }],
    ['disabled', { webSearch: 'live' }]] as const) {
    fakeServer(lab, log, { given });
    await assert.rejects(runTurn(request, { ...task, ...role }), /tool isolation/);
  }

  assert.doesNotMatch(readFileSync(log, 'utf8'), /thread\/start/);

  // A web researcher's live search passes, and the ephemeral check comes next.
  fakeServer(lab, log, { given: 'live' });
  await assert.rejects(runTurn(request, { ...task, webSearch: 'live' }),
    /clean read-only worker/);
  assert.match(readFileSync(log, 'utf8'), /-c web_search="live"/);
});

test('starts no web researcher when the session turned its web search off', async (t) => {
  const lab = makeLab(t);
  const request = parent(lab);
  const log = join(lab.root, 'calls');
  const task = {
    selection: request, timeout: 5000, input: 'q', instructions: 'test', webSearch: 'live',
    signal: new AbortController().signal, started: () => assert.fail(),
  };

  fakeServer(lab, log, { given: 'live', own: 'disabled' });
  await assert.rejects(runTurn(request, task), {
    message: 'Web search is off in this session\'s Codex config. '
      + 'Set web_search = "live" in config.toml to start a web-researcher',
  });
  assert.doesNotMatch(readFileSync(log, 'utf8'), /web_search=|thread\/start/);

  // A live, cached or unset setting lets the start go on to its thread check.
  for (const own of ['live', 'cached', undefined]) {
    writeFileSync(log, '');
    fakeServer(lab, log, { given: 'live', own });
    await assert.rejects(runTurn(request, task), /clean read-only worker/);
    assert.match(readFileSync(log, 'utf8'), /-c web_search="live"/);
  }
});

test('renames a titled worker to the state its job ends in', async (t) => {
  const request = parent(makeLab(t));
  const title = 'orchestra:reader 12345678 · isolated · medium';

  async function end(accept: () => void, cancel = new AbortController()): Promise<string[]> {
    const names: string[] = [];

    await runTurn(request, {
      selection: request, title, timeout: 5000, input: 'q', instructions: 'test',
      signal: cancel.signal, accept, started: () => undefined, ended(state) {
        names.push(state);
      },
    }, (context, task, notify) => {
      assert.equal(task.title, title);
      const threadId = context.session;
      const stopped = Promise.resolve();
      const call = (method: string, params: Readonly<Record<string, unknown>>) => {
        const turn = { id: 't', status: 'completed' };

        if (method === 'thread/name/set') {
          names.push(String(params.name));
          // A cancel that comes after the worker ended changes neither state.
          cancel.abort();
        } else {
          notify('item/completed', { threadId, item: { type: 'agentMessage', text: 'ok' } });
          notify('turn/completed', { threadId, turn });
        }

        return Promise.resolve({ turn });
      };

      return Promise.resolve({ threadId, close: () => stopped,
        server: { call, close: () => undefined, stopped } });
    }).catch((error: unknown) => {
      names.push(error instanceof Error ? error.message : String(error));
    });

    return names;
  }

  const cancel = new AbortController();

  assert.deepEqual(await end(() => undefined), ['done', `${ title } · done`]);
  assert.deepEqual(await end(() => {
    throw new Error('Incomplete answer');
  }), ['failed', `${ title } · failed`, 'Incomplete answer']);
  assert.deepEqual(await end(() => {
    cancel.abort();
    cancel.signal.throwIfAborted();
  }, cancel), ['cancelled', `${ title } · cancelled`, 'Worker cancelled']);
});

test('one deadline covers setup and clarification', { timeout: 3000 }, async (t) => {
  const request = parent(makeLab(t));
  const limit = new AbortController();
  const timer = t.mock.method(AbortSignal, 'timeout', () => limit.signal);
  const stopped = Promise.withResolvers<undefined>();
  const calls: string[] = [];

  await assert.rejects(runTurn(request, {
    selection: request, timeout: 50, input: 'q', instructions: 'verify', clarify: () => 'again',
    signal: new AbortController().signal, started: () => assert.fail(),
  }, (context, task, notify) => {
    assert.equal(timer.mock.callCount(), 1);
    const threadId = context.session;
    const close = () => {
      stopped.resolve(undefined);
    };
    const call = async (method: string) => {
      calls.push(method);
      const turn = { id: 't', status: 'completed' };

      if (method === 'turn/interrupt') {
        await stopped.promise;

        return {};
      }

      if (calls.length === 2) {
        limit.abort();
        assert.ok(task.signal.aborted);
      }

      notify('item/completed', { threadId, item: { type: 'agentMessage', text: 'ok' } });
      notify('turn/completed', { threadId, turn });

      return { turn };
    };

    return Promise.resolve({ threadId, close() {
      close();

      return stopped.promise;
    },
    server: { call, close, stopped: stopped.promise } });
  }), /timed out/);
  assert.equal(timer.mock.callCount(), 1);
  assert.deepEqual(calls, ['turn/start', 'turn/start', 'turn/interrupt']);
});

function desktop(lab: Lab): Lab {
  const search = lab.env.PATH ?? '';
  const cli = isAbsolute(lab.cli) ? lab.cli : search.split(delimiter)
    .map((dir) => join(dir, lab.cli)).find((file) => existsSync(file));

  assert.ok(cli !== undefined);
  const bin = join(lab.root, 'bin');

  mkdirSync(bin);
  writeFileSync(join(bin, 'codex'), '#!/bin/sh\necho "codex-cli 0.100.0"\n', { mode: 0o700 });

  return { ...lab, cli, env: {
    ...lab.env, PATH: `${ bin }${ delimiter }${ search }`, CODEX_APP_RUNTIME_CLI_PATH: cli,
  } };
}

test('a desktop hook takes priority over the CLI on PATH',
  live, async (t) => {
    const lab = desktop(makeLab(t));
    const probe = await runScenario(lab, reader, { install: (profile) => {
      installYapus(profile, 'orchestra');
    } });
    const reply = toolReplies(probe.messages.at(-1) ?? '[]').at(-1);

    assert.equal(reply?.verdict, 'DONE', JSON.stringify(reply));
  });

test('the parent keeps its custom MCP servers while a fresh reader starts none',
  live, async (t) => {
    const lab = makeLab(t);
    const marker = join(lab.root, 'server-starts');
    const program = join(lab.root, 'sentinel.mjs');
    const bridge = join(import.meta.dirname, '../fixtures/bridge/main.ts');

    writeFileSync(program, [
      "import { appendFileSync } from 'node:fs';",
      `appendFileSync(${ JSON.stringify(marker) }, process.cwd() + '\\n');`,
      `await import(${ JSON.stringify(bridge) });`,
    ].join('\n'));
    let original = '';
    const probe = await runScenario(lab, reader, { install() {
      installYapus(lab, 'orchestra');
      appendFileSync(join(lab.codex, 'config.toml'), [
        '', '[mcp_servers.user_one]', 'command = "node"', `args = ["${ program }"]`,
        '[mcp_servers.user-two]', 'command = "node"', `args = ["${ program }"]`, '',
      ].join('\n'));
      original = readFileSync(join(lab.codex, 'config.toml'), 'utf8');
    } });
    const reply = toolReplies(probe.messages.at(-1) ?? '[]').at(-1);

    assert.equal(reply?.verdict, 'DONE', JSON.stringify(reply));
    const child = probe.messages.findIndex((text) => !text.includes('fixture-task'));

    assert.ok(child > 0);
    assert.match(probe.tools[0] ?? '', /mcp__user_one/);
    assert.doesNotMatch(probe.tools[child] ?? '', /mcp__|spawn_agent|exec_command/);
    const starts = readFileSync(marker, 'utf8').trim().split('\n');

    assert.equal(starts.length, 2);
    assert.deepEqual([...new Set(starts)], [lab.cwd]);
    assert.equal(readFileSync(join(lab.codex, 'config.toml'), 'utf8'), original);
  });
