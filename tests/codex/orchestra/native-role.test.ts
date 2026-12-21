import assert from 'node:assert/strict';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { checkCommand } from '../../../hooks/codex/orchestra/check-command.ts';
import { dispatch } from '../../../hooks/codex/orchestra/jobs/dispatch.ts';
import {
  type Job, reserve, settle, snapshot,
} from '../../../hooks/codex/orchestra/jobs/ledger.ts';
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
import {
  writeRunState,
} from '../../../hooks/claude/autonomia/afk/state/write-run-state.ts';
import { getRunState } from '../../hooks/claude/shared/afk/helpers/make-afk-run.ts';
import { installYapus } from '../fixtures/install-yapus.ts';
import { live, makeLab } from '../fixtures/make-lab.ts';
import { nativeSteps, type Version, VERSIONS } from '../fixtures/native-steps.ts';
import { runScenario } from '../fixtures/run-scenario.ts';
import type { Step } from '../fixtures/start-provider.ts';

const META = '_meta';
const TURN = 'x-codex-turn-metadata';
const TYPE = 'orchestra:mcp-operator';
const SPAWN = { agent_type: TYPE, message: 'Use the probe' } as const;
const CHILD = { agent_type: TYPE, agent_id: 'child' } as const;
const V2_SPAWN = { ...SPAWN, task_name: 'operator' } as const;
const V2_CALL = { tool_name: 'collaborationspawn_agent', tool_input: V2_SPAWN } as const;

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

test('v2 admits only the current root turn and the named operator', async (t) => {
  const { hook, directory, event } = setup(t);
  const pre = { ...hook.input, ...V2_CALL };

  assert.match(JSON.stringify(await event('PreToolUse', {
    ...pre, tool_input: { ...V2_SPAWN, agent_type: 'default' },
  })), /deny/);
  assert.match(JSON.stringify(await event('PreToolUse', { ...pre, agent_id: 'child' })), /deny/);
  assert.match(JSON.stringify(await event('PreToolUse', {
    ...pre, tool_input: { ...V2_SPAWN, task_name: 'bad-name' },
  })), /deny/);
  assert.match(JSON.stringify(await event('PreToolUse', { ...pre, turn_id: 'old' })), /deny/);
  assert.match(JSON.stringify(await event('PreToolUse', {
    ...pre, tool_name: 'collaborationfollowup_task',
  })), /deny/);
  assert.equal(await event('PreToolUse', pre), undefined);
  assert.match(JSON.stringify(await event('PreToolUse', { ...pre, tool_use_id: 'other' })), /deny/);
  assert.equal(snapshot(directory).jobs.length, 1);
});

function childRollout(hook: Hook, child: string, meta: Fields): string {
  const path = join(String(hook.env.CODEX_HOME), 'sessions', `${ child }.jsonl`);

  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, `${ JSON.stringify({ type: 'session_meta', payload: {
    id: child, parent_thread_id: hook.session, agent_role: TYPE, ...meta,
  } }) }\n`);

  return path;
}

test('v2 pairs concurrent reservations by child task path before a spawn reply', async (t) => {
  const { hook, admit, event, directory } = setup(t);

  assert.equal(admit(V2_CALL), undefined);
  assert.equal(admit({ ...V2_CALL, tool_use_id: 'other',
    tool_input: { ...V2_SPAWN, task_name: 'second' } }), undefined);
  assert.equal(await event('PostToolUse', { ...hook.input, ...V2_CALL,
    tool_response: '{"task_name":"/root/operator"}' }), undefined);
  assert.equal(snapshot(directory).jobs[0]?.state, 'reserved');
  await event('SubagentStart', { ...CHILD, agent_id: 'second',
    transcript_path: childRollout(hook, 'second', { agent_path: '/root/second' }) });
  await event('SubagentStop', {
    ...CHILD, agent_id: 'second', last_assistant_message: 'DONE\nSecond',
  });
  await event('SubagentStart', { ...CHILD,
    transcript_path: childRollout(hook, 'child', { agent_path: '/root/operator' }) });
  assert.deepEqual(snapshot(directory).jobs.map((job) => [job.thread, job.state]),
    [['child', 'running'], ['second', 'completed']]);
});

test('v2 leaves reservations alone for another parent’s child metadata', async (t) => {
  const { hook, admit, event, directory } = setup(t);

  assert.equal(admit(V2_CALL), undefined);
  await event('SubagentStart', { ...CHILD,
    transcript_path: childRollout(hook, 'child', {
      agent_path: '/root/operator', parent_thread_id: 'foreign',
    }) });
  assert.equal(snapshot(directory).jobs[0]?.state, 'reserved');
});

test('names the operator in the session start instructions', (t) => {
  const { hook } = setup(t);

  assert.match(JSON.stringify(register({ ...hook, event: 'SessionStart' })),
    /spawn_agent may start orchestra:mcp-operator\./);
});

test('denies a Codex repository marker and an active run of the profile or Claude', (t) => {
  const { hook, admit } = setup(t);

  writeFileSync(join(hook.initial, '.git/yapus-codex-afk'), 'running');
  assert.match(JSON.stringify(admit()), /active run/i);
  const profile = setup(t);

  const state = codexStateRoot(profile.hook.env);
  const now = new Date().toISOString();

  writeRunState(state, 'other', { ...getRunState(profile.hook.initial, 'other', now) });
  assert.match(JSON.stringify(profile.admit()), /active run/i);
  // What a session that closed during its run leaves behind.
  const closed = setup(t);

  writeRecord(join(codexStateRoot(closed.hook.env), 'afk-active'), {});
  assert.doesNotMatch(JSON.stringify(closed.admit() ?? {}), /active run/i);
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

async function operatorScenario(t: TestContext, version: Version): Promise<void> {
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

    const ids = nativeSteps.agentIds(messages.at(-1) ?? '');

    if (++parent === 1) {
      return nativeSteps.spawnCall(version, V2_SPAWN);
    }

    return parent === 2 && ids.length > 0 ? nativeSteps.waitCall(version, ids) : 'finish';
  }, { version, install() {
    installYapus(lab, 'orchestra');
    appendFileSync(join(lab.codex, 'config.toml'), '\n[mcp_servers.labtool]\ncommand = "node"\n'
      + `args = [${ JSON.stringify(bridge) }]\n`);
  } });

  assert.match(readFileSync(join(lab.root, 'home/bridge'), 'utf8'), /probe/);
  assert.match(probe.messages.at(-1) ?? '', /DONE.*fixture-mcp/);
  assert.equal(child, 3);
  assert.ok(root !== undefined);
  const [job] = snapshot(join(codexRuntime(lab.env, root), 'orchestra')).jobs;

  assert.equal(job?.state, 'completed');
  assert.equal(job.verdict, 'DONE');
}

test('a v1 native operator calls labtool and corrects a missing verdict', live, async (t) => {
  await operatorScenario(t, 'v1');
});

test('a v2 native operator calls labtool and corrects a missing verdict', live, async (t) => {
  await operatorScenario(t, 'v2');
});

const CAP = 'collab spawn failed: agent thread limit reached';

type Event = (name: string, input: Fields) => Promise<Fields | undefined>;

function parentRollout(hook: Hook, ...rows: readonly Fields[]): string {
  const path = join(String(hook.env.CODEX_HOME), 'sessions', 'parent.jsonl');

  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, [{ type: 'session_meta', payload: { id: hook.session } }, ...rows]
    .map((row) => JSON.stringify(row)).join('\n'));

  return path;
}

function outputRow(output: string): Fields {
  return { type: 'response_item', payload: {
    type: 'function_call_output', call_id: 'call', output,
  } };
}

const STARTED = { type: 'event_msg', payload: { type: 'item_completed', item: {
  type: 'SubAgentActivity', id: 'call', kind: 'started', agent_path: '/root/operator',
  agent_thread_id: 'child',
} } } as const;

// Each version's first and second operator calls, its spawn record, the reply and activity
// that name the child, its stop tool and target, and the hook that binds the child.
const CASES = {
  v1: {
    first: {}, next: { tool_use_id: 'next' }, namespace: 'multi_agent_v1', args: SPAWN,
    reply: '{"agent_id":"child"}', activity: [], stop: 'multi_agent_v1close_agent',
    target: 'child',
    bind: (hook: Hook, event: Event) => event('PostToolUse', {
      ...hook.input, tool_response: '{"agent_id":"child"}',
    }),
  },
  v2: {
    first: V2_CALL, next: { ...V2_CALL, tool_use_id: 'next',
      tool_input: { ...V2_SPAWN, task_name: 'next' } }, namespace: 'collaboration',
    args: V2_SPAWN, reply: '{"task_name":"/root/operator"}', activity: [STARTED],
    stop: 'collaborationinterrupt_agent', target: '/root/operator',
    bind: (hook: Hook, event: Event) => event('SubagentStart', {
      ...CHILD, transcript_path: childRollout(hook, 'child', { agent_path: '/root/operator' }),
    }),
  },
} as const;

function spawnRow(version: Version, change: Fields = {}): Fields {
  const { namespace, args } = CASES[version];

  return { type: 'response_item', payload: {
    type: 'function_call', namespace, name: 'spawn_agent', call_id: 'call',
    arguments: JSON.stringify(args), ...change,
  } };
}

// Three managed jobs beside the first operator fill the four pending places.
function fillPlaces(directory: string): void {
  const job = { role: 'reader', limit: 60, capacity: 4, generation: 1, tree: 'tree' } as const;

  reserve(directory, { ...job, call: 'one' });
  reserve(directory, { ...job, call: 'two' });
  reserve(directory, { ...job, call: 'three' });
}

// A parent's tool call that reads nothing of Orchestra's own.
function shellCall(event: Event, transcript: string): Promise<Fields | undefined> {
  return event('PreToolUse', {
    turn_id: 'turn', tool_name: 'Bash', tool_input: { command: 'ls' }, tool_use_id: 'shell',
    transcript_path: transcript,
  });
}

// The first job's state after a parent's hook reads a rollout of these rows.
async function stateAfter({ hook, event, directory }: {
  readonly hook: Hook; readonly event: Event; readonly directory: string;
}, ...rows: readonly Fields[]): Promise<string | undefined> {
  await shellCall(event, parentRollout(hook, ...rows));

  return snapshot(directory).jobs[0]?.state;
}

function stopCall(version: Version, event: Event, { target, transcript }: {
  readonly target: string; readonly transcript?: string;
}) {
  return event('PostToolUse', {
    turn_id: 'turn', tool_name: CASES[version].stop, tool_input: { target },
    tool_use_id: 'stop', tool_response: '{"previous_status":"running"}',
    transcript_path: transcript,
  });
}

for (const version of VERSIONS) {
  const { first, next, reply, activity, target, bind } = CASES[version];

  test(`a ${ version } failed start frees its pending place and keeps its launch`, async (t) => {
    const { hook, admit, event, directory } = setup(t);
    const { store } = inherit(hook);
    const spawn = (transcript: string) => event('PreToolUse', {
      ...hook.input, ...next, transcript_path: transcript,
    });

    assert.equal(admit(first), undefined);
    fillPlaces(directory);
    assert.match(JSON.stringify(admit(next)), /busy/);
    assert.match(JSON.stringify(await spawn(parentRollout(hook, spawnRow(version)))), /busy/);
    assert.match(JSON.stringify(await spawn(parentRollout(hook, spawnRow(version),
      outputRow(reply)))), /busy/);
    assert.match(JSON.stringify(await spawn(parentRollout(hook, spawnRow(version),
      outputRow(CAP), STARTED))), /busy/);
    assert.equal(snapshot(directory).jobs[0]?.state, 'reserved');
    assert.equal(workRecord(store, 'work').remaining, 2);
    assert.equal(await spawn(parentRollout(hook, spawnRow(version), outputRow(CAP))), undefined);
    const [failed] = snapshot(directory).jobs;

    assert.equal(failed?.state, 'failed');
    assert.equal(failed.text, CAP);
    assert.equal(snapshot(directory).jobs.length, 5);
    assert.equal(workRecord(store, 'work').remaining, 1);
    await bind(hook, event);
    await event('SubagentStop', { ...CHILD, last_assistant_message: 'DONE\nLate' });
    assert.deepEqual(snapshot(directory).jobs[0], failed);
    assert.equal(workRecord(store, 'work').remaining, 1);
  });

  test(`a ${ version } spawn record that proves no failure keeps its reservation`, async (t) => {
    const { hook, admit, event, directory } = setup(t);
    const state = async (...rows: readonly Fields[]) => {
      await shellCall(event, parentRollout(hook, ...rows));

      return snapshot(directory).jobs[0]?.state;
    };

    assert.equal(admit(first), undefined);
    assert.equal(await state(spawnRow(version, { namespace: 'other' }), outputRow(CAP)),
      'reserved');
    assert.equal(await state(spawnRow(version, {
      arguments: JSON.stringify({ ...V2_SPAWN, agent_type: 'default' }),
    }), outputRow(CAP)), 'reserved');
    assert.equal(await state(spawnRow(version), outputRow('{"error":"interrupted"}')),
      'reserved');
    assert.equal(await state(spawnRow(version), outputRow(CAP), outputRow(CAP)), 'reserved');
    assert.equal(await state(spawnRow(version), spawnRow(version), outputRow(CAP)), 'reserved');
    assert.equal(await state(outputRow(CAP)), 'reserved');
    assert.equal(await state(spawnRow(version), outputRow(CAP)), 'failed');
  });

  test(`a ${ version } spawn answered in JSON or cut JSON keeps its reservation`, async (t) => {
    const lab = setup(t);

    assert.equal(lab.admit(first), undefined);
    assert.equal(await stateAfter(lab, spawnRow(version), outputRow('[]')), 'reserved');
    assert.equal(await stateAfter(lab, spawnRow(version), outputRow('null')), 'reserved');
    assert.equal(await stateAfter(lab, spawnRow(version), outputRow('42')), 'reserved');
    assert.equal(await stateAfter(lab, spawnRow(version), outputRow('"refused"')), 'reserved');
    assert.equal(await stateAfter(lab, spawnRow(version), outputRow('{"agent_id":')),
      'reserved');
    assert.equal(await stateAfter(lab, spawnRow(version), outputRow(' [1,')), 'reserved');
    assert.equal(await stateAfter(lab, spawnRow(version), outputRow(CAP)), 'failed');
  });

  test(`a ${ version } refusal recorded before the job's spawn keeps its reservation`,
    async (t) => {
      const lab = setup(t);

      assert.equal(lab.admit(first), undefined);
      assert.equal(await stateAfter(lab, outputRow(CAP), spawnRow(version)), 'reserved');
      assert.equal(await stateAfter(lab, outputRow(CAP), spawnRow(version), outputRow(CAP)),
        'failed');
    });

  test(`a ${ version } interrupt ends its job and a late end changes nothing`, async (t) => {
    const { hook, admit, event, stop, directory } = setup(t);
    const { store } = inherit(hook);

    assert.equal(admit(first), undefined);
    await bind(hook, event);
    assert.equal(snapshot(directory).jobs[0]?.state, 'running');
    assert.equal(await stopCall(version, event, { target }), undefined);
    const [cancelled] = snapshot(directory).jobs;

    assert.equal(cancelled?.state, 'cancelled');
    assert.equal(await stop('DONE\nLate'), undefined);
    await stopCall(version, event, { target });
    assert.deepEqual(snapshot(directory).jobs, [cancelled]);
    assert.equal(workRecord(store, 'work').remaining, 2);
    assert.equal(admit(next), undefined);
    assert.equal(workRecord(store, 'work').remaining, 1);
  });

  test(`a ${ version } interrupt by child id ends a reservation its spawn names`, async (t) => {
    const { hook, admit, event, directory } = setup(t);
    const transcript = parentRollout(hook, spawnRow(version), outputRow(reply), ...activity);

    assert.equal(admit(first), undefined);
    await stopCall(version, event, { target: 'other', transcript });
    assert.equal(snapshot(directory).jobs[0]?.state, 'reserved');
    await stopCall(version, event, { target: 'child', transcript });
    assert.equal(snapshot(directory).jobs[0]?.state, 'cancelled');
  });
}

test('v2 interrupt ends a reservation before its child binds', async (t) => {
  const { hook, admit, event, directory } = setup(t);

  assert.equal(admit(V2_CALL), undefined);
  await stopCall('v2', event, { target: '/root/operator' });
  await CASES.v2.bind(hook, event);
  assert.deepEqual(snapshot(directory).jobs.map((job) => [job.state, job.thread]),
    [['cancelled', undefined]]);
});

test('passes a parent tool call over an unreadable ledger and refuses a launch', async (t) => {
  const { hook, admit, event, directory } = setup(t);
  const transcript = parentRollout(hook);
  const settings = join(codexStateRoot(hook.env), 'sessions/root/orchestra');

  writeRecord(join(directory, 'jobs.json'), { format: 2 });
  assert.equal(await shellCall(event, transcript), undefined);
  assert.throws(() => admit(), /Invalid Orchestra ledger/);
  mkdirSync(settings, { recursive: true });
  writeFileSync(join(settings, 'mode'), 'off');
  assert.equal(await shellCall(event, transcript), undefined);
});

// The parent's script: its first step, then a step built from the children's ids, then the end.
async function liveJobs(t: TestContext, version: Version, options: {
  readonly first: Step; readonly next: (ids: readonly string[]) => Step;
  readonly child: readonly Step[]; readonly config?: string;
}): Promise<readonly Job[]> {
  const lab = makeLab(t);
  const children = new Map<string, number>();
  let root: string | undefined;
  let parent = 0;

  await runScenario(lab, ({ messages }, thread) => {
    root ??= thread;

    if (thread !== root) {
      const index = children.get(thread) ?? 0;

      children.set(thread, index + 1);

      return options.child[index] ?? 'finish';
    }

    const ids = nativeSteps.agentIds(messages.at(-1) ?? '');

    if (++parent === 1) {
      return options.first;
    }

    return parent === 2 && ids.length > 0 ? options.next(ids) : 'finish';
  }, { version, install() {
    installYapus(lab, 'orchestra');
    appendFileSync(join(lab.codex, 'config.toml'), options.config ?? '');
  } });

  assert.ok(root !== undefined);

  return snapshot(join(codexRuntime(lab.env, root), 'orchestra')).jobs;
}

// Two operators in one response under a cap of one thread; the first child still runs when the
// second spawn asks for a thread.
function capRun(version: Version) {
  return {
    first: { batch: [nativeSteps.spawnCall(version, V2_SPAWN),
      nativeSteps.spawnCall(version, { ...V2_SPAWN, task_name: 'second' })] },
    next: (ids: readonly string[]) => nativeSteps.waitCall(version, ids),
    child: [{ name: 'exec_command', args: { cmd: 'sleep 3' } }, { text: 'DONE\nfixture-child' }],
    config: '\n[agents]\nmax_threads = 1\n',
  } as const;
}

// One operator whose child sleeps until the parent stops it.
function interruptRun(version: Version) {
  return {
    first: nativeSteps.spawnCall(version, V2_SPAWN),
    next: ([id]: readonly string[]) => nativeSteps.stopCall(version, String(id)),
    child: [{ name: 'exec_command', args: { cmd: 'sleep 20' } }, { text: 'DONE\nlate' }],
  } as const;
}

for (const version of VERSIONS) {
  test(`a ${ version } spawn past Codex's thread cap frees its place`, live, async (t) => {
    const jobs = await liveJobs(t, version, capRun(version));

    assert.deepEqual(jobs.map((job) => job.state), ['completed', 'failed']);
    assert.match(String(jobs[1]?.text), /thread limit/);
  });

  test(`a ${ version } interrupt ends its running operator`, live, async (t) => {
    const jobs = await liveJobs(t, version, interruptRun(version));

    assert.deepEqual(jobs.map((job) => job.state), ['cancelled']);
  });
}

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
  mkdirSync(join(profile, 'sessions'), { recursive: true });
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

test('v2 reconnect pairs the call with its started activity and saved stop', async (t) => {
  const { hook, admit, directory, stop } = setup(t);

  assert.equal(admit(V2_CALL), undefined);
  await stop('DONE\nEvidence');
  const [job] = snapshot(directory).jobs;

  assert.ok(job !== undefined);
  const { run, spawn, reply } = reconnect(hook, job.id);
  const v2Spawn = { ...spawn, payload: { ...spawn.payload, namespace: 'collaboration',
    arguments: JSON.stringify(V2_SPAWN) } };
  const v2Reply = { ...reply, payload: { ...reply.payload,
    output: JSON.stringify({ task_name: '/root/operator' }) } };
  const activity = { type: 'event_msg', payload: { type: 'item_completed', item: {
    type: 'SubAgentActivity', id: 'call', kind: 'started', agent_path: '/root/operator',
    agent_thread_id: 'child',
  } } };
  const foreign = { ...activity, payload: { ...activity.payload, item: {
    ...activity.payload.item, agent_path: '/root/foreign',
  } } };

  assert.equal((await run('root', v2Spawn, v2Reply)).state, 'reserved');
  assert.equal((await run('root', v2Spawn, foreign, v2Reply)).state, 'reserved');
  assert.equal((await run('root', v2Spawn, activity, { ...v2Reply, payload: {
    ...v2Reply.payload, output: JSON.stringify({ task_name: '/root/foreign' }),
  } })).state, 'reserved');
  assert.equal((await run('root', v2Spawn, activity)).state, 'completed');
  assert.equal(snapshot(directory).jobs[0]?.thread, 'child');
});

test('an operator completes after 120001 ms', async (t) => {
  const { admit, bind, directory, status, stop } = setup(t);

  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  admit();
  await bind();
  t.mock.timers.tick(120001);
  await stop('DONE\nLate');
  const [job] = snapshot(directory).jobs;

  assert.ok(job !== undefined);
  assert.equal(job.state, 'completed');
  assert.equal(job.text, 'DONE\nLate');
  assert.equal('deadline' in await status(job.id), false);
});

test('v2 interrupt accepts a bare task name', async (t) => {
  const { hook, admit, event, directory } = setup(t);

  assert.equal(admit(V2_CALL), undefined);
  await CASES.v2.bind(hook, event);
  await stopCall('v2', event, { target: 'operator' });
  assert.equal(snapshot(directory).jobs[0]?.state, 'cancelled');
});

test('a child of an interrupted job stops without a correction', async (t) => {
  const { hook, admit, event, stop, directory } = setup(t);

  assert.equal(admit(V2_CALL), undefined);
  await CASES.v2.bind(hook, event);
  await stopCall('v2', event, { target: 'operator' });
  assert.equal(await stop('no verdict line'), undefined);
  assert.equal(snapshot(directory).jobs[0]?.state, 'cancelled');
});

test('a deleted worktree of another Claude project allows admission', (t) => {
  const { hook, admit } = setup(t);
  const path = join(userData(hook.home),
    'state/claude/profile/yapus/sessions/s/autonomia/afk.json');
  const { cwd } = makeLab(t);

  writeRecord(path, { projectRoot: cwd, workRoot: join(cwd, 'deleted') });
  assert.equal(admit(), undefined);
});

test('v1 refuses another task for a completed operator', async (t) => {
  const lab = setup(t);
  const send = () => lab.event('PreToolUse', { tool_name: 'multi_agent_v1send_input',
    tool_input: { target: 'child', message: 'Continue' } });

  lab.admit();
  await lab.bind();
  assert.equal(await send(), undefined);
  await lab.stop('DONE');
  assert.match(JSON.stringify(await send() ?? {}), /deny.*spawn_agent/);
});

test('v2 directs a follow-up for a completed operator to spawn_agent', async (t) => {
  const lab = setup(t);

  lab.admit(V2_CALL);
  await CASES.v2.bind(lab.hook, lab.event);
  await lab.stop('DONE');
  const reply = await lab.event('PreToolUse', { tool_name: 'collaborationfollowup_task',
    tool_input: { target: 'operator', message: 'Continue' } });

  assert.match(JSON.stringify(reply ?? {}), /deny.*spawn_agent/);
});

test('v1 passes input for another agent after an operator ended', async (t) => {
  const lab = setup(t);

  lab.admit();
  await lab.bind();
  await lab.stop('DONE');
  const reply = await lab.event('PreToolUse', { tool_name: 'multi_agent_v1send_input',
    tool_input: { target: 'another-thread', message: 'Continue' } });

  assert.doesNotMatch(JSON.stringify(reply ?? {}), /spawn_agent/);
});

test('v2 does not direct a follow-up for a running operator to spawn_agent', async (t) => {
  const lab = setup(t);

  lab.admit(V2_CALL);
  await CASES.v2.bind(lab.hook, lab.event);
  const reply = await lab.event('PreToolUse', { tool_name: 'collaborationfollowup_task',
    tool_input: { target: 'operator', message: 'Continue' } });

  assert.match(JSON.stringify(reply ?? {}), /deny.*budget reservation/);
});

test('v2 retries the same operator name after a thread cap refusal', async (t) => {
  const lab = setup(t);

  lab.admit(V2_CALL);
  await shellCall(lab.event, parentRollout(lab.hook, spawnRow('v2'), outputRow(CAP)));
  assert.equal(snapshot(lab.directory).jobs[0]?.state, 'failed');
  assert.equal(lab.admit({ ...V2_CALL, tool_use_id: 'retry' }), undefined);
  await CASES.v2.bind(lab.hook, lab.event);
  assert.equal(snapshot(lab.directory).jobs[1]?.thread, 'child');
});

test('an oversized operator answer must be shortened', async (t) => {
  const lab = setup(t);
  const answer = `DONE\n${ 'x'.repeat(12001) }`;

  lab.admit();
  await lab.bind();
  const correction = await lab.stop(answer);

  assert.equal(correction?.decision, 'block');
  assert.match(String(correction.reason), /12000/);
  assert.equal(await lab.stop(answer, true), undefined);
  assert.equal(snapshot(lab.directory).jobs[0]?.state, 'failed');
});
