import assert from 'node:assert/strict';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { checkCommand } from '../../../hooks/codex/orchestra/check-command.ts';
import { dispatch } from '../../../hooks/codex/orchestra/jobs/dispatch.ts';
import { reserve, settle, snapshot } from '../../../hooks/codex/orchestra/jobs/ledger.ts';
import { invocation, register } from '../../../hooks/codex/orchestra/register.ts';
import { SOURCE } from '../../../hooks/codex/package/resolve-plugins.ts';
import type { Hook } from '../../../hooks/codex/session/read-hook.ts';
import { handleEvent } from '../../../hooks/codex/session/run-hook.ts';
import { hashText } from '../../../hooks/shared/files/hash-text.ts';
import { type Fields, readRecord } from '../../../hooks/shared/files/read-record.ts';
import { writeRecord } from '../../../hooks/shared/files/write-record.ts';
import { projectIdentity } from '../../../hooks/shared/history/project-identity.ts';
import { workDirectory, workRecord } from '../../../hooks/shared/history/work-record.ts';
import {
  codexRuntime, codexStateRoot, machineStore, userData,
} from '../../../hooks/shared/store/layout/machine-store.ts';
import { installYapus } from '../fixtures/install-yapus.ts';
import { live, makeLab } from '../fixtures/make-lab.ts';
import { runScenario } from '../fixtures/run-scenario.ts';
import type { Step } from '../fixtures/start-provider.ts';

const META = '_meta';
const TURN = 'x-codex-turn-metadata';
const TYPE = 'orchestra:mcp-operator';
const SPAWN = { agent_type: TYPE, message: 'Use the probe' } as const;
const CHILD = { agent_type: TYPE, agent_id: 'child' } as const;

function setup(t: TestContext) {
  const { cwd, env, codex } = makeLab(t);
  const session = 'root';
  const runtime = codexRuntime(env, session);
  const directory = join(runtime, 'orchestra');
  const hook: Hook = {
    session, runtime, env, home: String(env.HOME), initial: cwd, root: SOURCE,
    version: '1', plugin: 'orchestra', dependencies: [], event: 'PreToolUse', input: {
      turn_id: 'turn', tool_name: 'spawn_agent', tool_input: SPAWN, tool_use_id: 'call',
    },
  };
  const admit = (input: Fields = {}) => register({ ...hook, input: { ...hook.input, ...input } });
  const event = (name: string, input: Fields) => checkCommand({ ...hook, event: name, input });
  const bind = () => event('PostToolUse', {
    ...hook.input, tool_response: '{"agent_id":"child","nickname":"A"}',
  });
  const stop = (message: string, isActive = false) => event('SubagentStop', {
    ...CHILD, last_assistant_message: message, stop_hook_active: isActive,
  });
  const status = (id: string) => dispatch({
    ...hook, profile: codex, plugin: SOURCE, name: 'status', call: 'status', args: { id },
    mode: 'read-only', effort: 'medium', model: 'parent',
  }, new Map());

  handleEvent({ ...hook, event: 'SessionStart' });
  handleEvent({ ...hook, event: 'UserPromptSubmit' });

  return { hook, directory, admit, event, bind, stop, status };
}

test('admits only the current root turn and the named operator', (t) => {
  const { admit } = setup(t);

  assert.match(JSON.stringify(admit({ agent_id: 'child' })), /deny/);
  assert.match(JSON.stringify(admit({ agent_type: TYPE })), /deny/);
  assert.match(JSON.stringify(admit({ parent_thread_id: 'root' })), /deny/);
  assert.match(JSON.stringify(admit({ turn_id: 'old' })), /deny/);
  assert.match(JSON.stringify(admit({ tool_input: {} })), /deny/);
  assert.match(JSON.stringify(admit({ tool_input: { agent_type: 'worker' } })), /deny/);
  assert.match(JSON.stringify(admit({ tool_name: 'spawn_agents_on_csv' })), /deny/);
  assert.match(JSON.stringify(admit({ tool_name: 'resume_agent' })), /deny/);
  assert.equal(admit(), undefined);
});

test('names the operator in the session start instructions', (t) => {
  const { hook } = setup(t);

  assert.match(JSON.stringify(register({ ...hook, event: 'SessionStart' })),
    /spawn_agent may start orchestra:mcp-operator\./);
});

test('denies a Codex repository or profile marker and an active Claude run', (t) => {
  const { hook, admit } = setup(t);

  writeFileSync(join(hook.initial, '.git/yapus-codex-afk'), 'running');
  assert.match(JSON.stringify(admit()), /active run/i);
  const profile = setup(t);

  writeRecord(join(codexStateRoot(profile.hook.env), 'afk-active'), {});
  assert.match(JSON.stringify(profile.admit()), /active run/i);
  const claude = setup(t);

  writeRecord(join(userData(claude.hook.home), 'state/claude/profile/yapus/sessions/s',
    'autonomia/afk.json'), { workRoot: claude.hook.initial });
  assert.match(JSON.stringify(claude.admit()), /active run/i);
});

function inherit(hook: Hook) {
  const { initial, env, session } = hook;
  const store = { base: machineStore(hook.home), project: projectIdentity(initial, env).id };
  const owner = { session, client: 'codex' } as const;
  const slot = { store, ...owner, generation: 2, id: 'work' };

  writeRecord(join(workDirectory(store), 'work.json'), {
    format: 1, id: 'work', generation: 2, released: false, sessions: [owner], remaining: 3,
    stamp: { digest: 'tree', worktree: initial }, processes: [], baseline: 'base',
    point: { source: { ...owner, line: 1 }, decisions: [], task: 'read', summary: '', next: '' },
  });

  return slot;
}

test('shares three inherited launches across a replay and a child start', async (t) => {
  const { hook, directory, admit, event, bind, stop, status } = setup(t);
  const slot = inherit(hook);
  const { store } = slot;
  const managed = (call: string) => reserve(directory, {
    role: 'reader', slot, call, limit: 60, capacity: 4, generation: 2, tree: 'tree',
  });

  assert.equal(managed('one').kind, 'reserved');
  assert.equal(managed('two').kind, 'reserved');
  assert.equal(admit(), undefined);
  assert.match(JSON.stringify(admit()), /deny/);
  const contract = await event('SubagentStart', CHILD);

  assert.match(JSON.stringify(contract), /BLOCKED/);
  assert.match(JSON.stringify(contract), /MCP/);
  assert.equal(await event('PreToolUse', { ...CHILD, tool_name: 'mcp__labtool__probe' }),
    undefined);
  await bind();
  const [,,job] = snapshot(directory).jobs;

  assert.ok(job !== undefined);
  assert.equal(job.thread, 'child');
  assert.equal((await status(job.id)).state, 'running');
  assert.equal(managed('four').kind, 'over-limit');
  assert.match(JSON.stringify(admit({ tool_use_id: 'five' })), /deny/);
  assert.equal(workRecord(store, 'work').remaining, 0);
  assert.deepEqual(workRecord(store, 'work').processes, [process.pid, process.pid]);
  assert.equal(await stop('BLOCKED\nMissing tool'), undefined);
  assert.equal(snapshot(directory).jobs[2]?.verdict, 'BLOCKED');
  assert.equal(snapshot(directory).jobs[2]?.state, 'completed');
});

test('keeps the job open for one correction and fails a second invalid return', async (t) => {
  const { admit, bind, stop, directory } = setup(t);

  admit();
  await bind();
  assert.equal((await stop('DONE with no line'))?.decision, 'block');
  assert.equal(snapshot(directory).jobs[0]?.state, 'running');
  assert.equal(await stop('still missing', true), undefined);
  assert.equal(snapshot(directory).jobs[0]?.state, 'failed');
});

test('accepts a corrected return for the child bound by the spawn response', async (t) => {
  const { admit, bind, stop, directory } = setup(t);

  admit();
  await bind();
  await stop('missing');
  assert.equal(await stop('DONE\nEvidence', true), undefined);
  assert.equal(snapshot(directory).jobs[0]?.verdict, 'DONE');
});

test('a native operator calls labtool and corrects a missing verdict', live, async (t) => {
  const lab = makeLab(t);
  const bridge = join(import.meta.dirname, '../fixtures/bridge/main.ts');
  let root: string | undefined;
  let parent = 0;
  let child = 0;
  const steps: readonly Step[] = ['probe', { text: 'missing' }, { text: 'DONE\nfixture-mcp' }];
  const probe = await runScenario(lab, ({ messages }, thread) => {
    root ??= thread;

    if (thread !== root) {
      return steps[child++] ?? 'finish';
    }

    const id = /agent_id[^a-zA-Z0-9]+([0-9a-f-]{36})/.exec(messages.at(-1) ?? '')?.[1];

    if (++parent === 1) {
      return { namespace: 'multi_agent_v1', name: 'spawn_agent', args: SPAWN };
    }

    return parent === 2 && id !== undefined ? { namespace: 'multi_agent_v1', name: 'wait_agent',
      args: { targets: [id], timeout_ms: 10000 } } : 'finish';
  }, { install() {
    installYapus(lab, 'orchestra');
    appendFileSync(join(lab.codex, 'config.toml'), '\n[mcp_servers.labtool]\ncommand = "node"\n'
      + `args = [${ JSON.stringify(bridge) }]\n`);
  } });

  assert.match(readFileSync(join(lab.root, 'home/bridge'), 'utf8'), /probe/);
  assert.match(probe.messages.at(-1) ?? '', /DONE.*fixture-mcp/);
  assert.equal(child, 3);
});

test('never admits an uncounted operator with Orchestra switched off', async (t) => {
  const { hook, directory } = setup(t);
  const settings = join(codexStateRoot(hook.env), 'sessions/root/orchestra');

  mkdirSync(settings, { recursive: true });
  writeFileSync(join(settings, 'mode'), 'off');
  assert.match(JSON.stringify(await checkCommand(hook)), /deny/);
  assert.equal(snapshot(directory).jobs.length, 0);
});

test('pairs a child that finishes before the spawn response with its own call', async (t) => {
  const { admit, bind, stop, directory } = setup(t);

  admit();
  admit({ tool_use_id: 'other' });
  await stop('DONE\nEvidence');
  await bind();
  assert.deepEqual(snapshot(directory).jobs.map((job) => job.state), ['completed', 'reserved']);
});

test('refuses a Claude run past its deadline until it records an end', (t) => {
  const { hook, admit } = setup(t);
  const path = join(userData(hook.home),
    'state/claude/profile/yapus/sessions/s/autonomia/afk.json');
  const deadline = '2000-01-01T00:00:00Z';
  const endedAt: unknown = JSON.parse('null');

  writeRecord(path, { projectRoot: hook.initial, deadline, endedAt });
  assert.match(JSON.stringify(admit()), /active run/i);
  writeRecord(path, { projectRoot: hook.initial, deadline, endedAt: '2026-12-20T09:00:00Z' });
  assert.equal(admit(), undefined);
});

test('keeps the inherited charge after an early stop and an unreadable reply', async (t) => {
  const { hook, admit, event, directory, stop, bind } = setup(t);
  const { store } = inherit(hook);

  assert.equal(admit(), undefined);
  await stop('DONE\nEvidence');
  await event('PostToolUse', { ...hook.input, tool_response: '{' });
  assert.equal(workRecord(store, 'work').remaining, 2);
  assert.equal(snapshot(directory).jobs[0]?.state, 'reserved');
  await bind();
  assert.equal(snapshot(directory).jobs[0]?.state, 'completed');
  assert.equal(workRecord(store, 'work').remaining, 2);
});

test('keeps an operator reserved when the response lacks a child id', async (t) => {
  const { hook, admit, event, directory } = setup(t);

  admit();
  await event('PostToolUse', { ...hook.input, tool_response: { error: 'interrupted' } });
  assert.equal(snapshot(directory).jobs[0]?.state, 'reserved');
  await event('PostToolUse', { ...hook.input, tool_response: { agent_id: ' ' } });
  assert.equal(snapshot(directory).jobs[0]?.state, 'reserved');
});

function reconnect(hook: Hook, id: string) {
  const profile = String(hook.env.CODEX_HOME);
  const root = join(profile, 'plugins/cache/yapus/orchestra/1');
  const transcript = join(profile, 'sessions/parent.jsonl');
  const args = { id };
  const input = {
    tool_input: args, tool_name: 'mcp__yapus_orchestra__reconnect', model: 'parent',
    tool_use_id: 'control', turn_id: 'turn', transcript_path: transcript,
  };
  const turn = {
    model: 'parent', thread_id: hook.session, session_id: hook.session, turn_id: 'turn',
    workspaces: { [hook.initial]: {} }, reasoning_effort: 'medium', sandbox_mode: 'read-only',
  };
  const params = { name: 'reconnect', arguments: args, [META]: {
    sessionId: hook.session, threadId: hook.session, callId: 'control',
    plugin_id: 'orchestra@yapus', [TURN]: turn,
  } };
  const env = { ...hook.env, PLUGIN_ROOT: root };

  mkdirSync(root, { recursive: true });
  mkdirSync(join(profile, 'sessions'));
  const spawn = { type: 'response_item', payload: {
    type: 'function_call', namespace: 'multi_agent_v1', name: 'spawn_agent',
    call_id: 'call', arguments: JSON.stringify(SPAWN),
  } };
  const reply = { type: 'response_item', payload: {
    type: 'function_call_output', call_id: 'call', output: JSON.stringify({ agent_id: 'child' }),
  } };
  const run = (session: string, ...rows: readonly Fields[]) => {
    const meta = { type: 'session_meta', payload: { id: session } };

    writeFileSync(transcript, [meta, ...rows].map((row) => JSON.stringify(row)).join('\n'));
    assert.equal(register({ ...hook, input, root, env }), undefined);

    return dispatch(invocation(params, env), new Map());
  };

  return { run, spawn, reply };
}

test('reconnect settles a bound child from its saved stop without a reply', async (t) => {
  const { hook, admit, directory, stop } = setup(t);

  admit();
  await stop('DONE\nEvidence');
  assert.ok(existsSync(join(directory, 'returns', hashText('child'))));
  const [job] = snapshot(directory).jobs;

  assert.ok(job !== undefined);
  assert.ok(settle(directory, job.id, { generation: 1, state: 'running', thread: 'child' }));
  const { run } = reconnect(hook, job.id);

  assert.equal((await run('root')).state, 'completed');
  assert.equal(snapshot(directory).jobs[0]?.text, 'DONE\nEvidence');
  assert.equal(existsSync(join(directory, 'returns', hashText('child'))), false);
});

test('keeps a native stop while a managed refund cannot write the work record', async (t) => {
  const { hook, admit, bind, directory, stop } = setup(t);
  const slot = inherit(hook);

  admit();
  await bind();
  const { id } = reserve(directory, {
    role: 'reader', slot, call: 'managed', limit: 60, capacity: 4, generation: 2, tree: 'tree',
  });
  const path = join(directory, 'jobs.json');
  const saved = readRecord(path);
  const [native, managed] = snapshot(directory).jobs;

  assert.ok(native !== undefined && managed?.id === id);
  writeRecord(path, { ...saved, refund: { ...managed, state: 'failed' } });
  const record = join(workDirectory(slot.store), 'work.json');
  const work = workRecord(slot.store, slot.id);

  writeRecord(record, { ...work, released: true });
  await assert.rejects(stop('DONE'), /Cannot refund/);
  assert.equal(readRecord(join(directory, 'returns', hashText('child'))).text, 'DONE');
  writeRecord(record, work);
  assert.equal((await reconnect(hook, native.id).run('root')).state, 'completed');
  assert.equal(workRecord(slot.store, slot.id).remaining, 2);
});

test('reconnect pairs a saved stop with the interrupted spawn in the parent log', async (t) => {
  const { hook, admit, directory, stop } = setup(t);
  const { store } = inherit(hook);

  admit();
  admit({ tool_use_id: 'other' });
  await stop('DONE\nEvidence');
  const [job] = snapshot(directory).jobs;

  assert.ok(job !== undefined);
  const { run, spawn, reply } = reconnect(hook, job.id);

  assert.equal((await run('other', spawn, reply)).state, 'reserved');
  assert.equal((await run('root', reply)).state, 'reserved');
  assert.equal((await run('root', spawn, reply, reply)).state, 'reserved');
  const foreign = { ...spawn, payload: { ...spawn.payload, namespace: 'other' } };

  assert.equal((await run('root', foreign, reply)).state, 'reserved');
  assert.equal((await run('root', spawn, reply)).state, 'completed');
  assert.equal(snapshot(directory).jobs[0]?.verdict, 'DONE');
  assert.equal(snapshot(directory).jobs[1]?.state, 'reserved');
  assert.equal(workRecord(store, 'work').remaining, 1);
});

test('distinguishes an MCP call lookup from a native operator launch', () => {
  const guide = readFileSync(join(SOURCE, 'docs/codex/orchestra.md'), 'utf8');

  assert.match(guide, /The lookup uses no launch\./);
  assert.match(guide, /The native MCP operator takes one launch\./);
});

test('reconnect binds the interrupted call and waits for its child to stop', async (t) => {
  const { hook, admit, directory, stop } = setup(t);

  admit();
  const [job] = snapshot(directory).jobs;

  assert.ok(job !== undefined);
  const { run, spawn, reply } = reconnect(hook, job.id);

  assert.equal((await run('root', spawn, reply)).state, 'running');
  await stop('DONE\nEvidence');
  assert.equal(snapshot(directory).jobs[0]?.state, 'completed');
});
