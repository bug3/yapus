import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { checkCommand } from '../../../hooks/codex/orchestra/check-command.ts';
import { dispatch } from '../../../hooks/codex/orchestra/jobs/dispatch.ts';
import { reserve, snapshot } from '../../../hooks/codex/orchestra/jobs/ledger.ts';
import { register } from '../../../hooks/codex/orchestra/register.ts';
import { SOURCE } from '../../../hooks/codex/package/resolve-plugins.ts';
import type { Hook } from '../../../hooks/codex/session/read-hook.ts';
import { handleEvent } from '../../../hooks/codex/session/run-hook.ts';
import { type Fields } from '../../../hooks/shared/files/read-record.ts';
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

const TYPE = 'yapus-mcp-operator';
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

test('shares three inherited launches across a replay and a child start', async (t) => {
  const { hook, directory, admit, event, bind, stop, status } = setup(t);
  const { initial, env, session } = hook;
  const store = { base: machineStore(hook.home), project: projectIdentity(initial, env).id };
  const owner = { session, client: 'codex' } as const;
  const slot = { store, ...owner, generation: 2, id: 'work' };

  writeRecord(join(workDirectory(store), 'work.json'), {
    format: 1, id: 'work', generation: 2, released: false, sessions: [owner], remaining: 3,
    stamp: { digest: 'tree', worktree: initial }, processes: [], baseline: 'base',
    point: { source: { ...owner, line: 1 }, decisions: [], task: 'read', summary: '', next: '' },
  });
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

test('treats a null Claude end time as absent until the run ends', (t) => {
  const { hook, admit } = setup(t);
  const path = join(userData(hook.home),
    'state/claude/profile/yapus/sessions/s/autonomia/afk.json');
  const endedAt: unknown = JSON.parse('null');

  writeRecord(path, { projectRoot: hook.initial, endedAt });
  assert.match(JSON.stringify(admit()), /active run/i);
  writeRecord(path, { projectRoot: hook.initial, endedAt: '2026-12-20T09:00:00Z' });
  assert.equal(admit(), undefined);
});
