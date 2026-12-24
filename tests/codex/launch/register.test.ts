import assert from 'node:assert/strict';
import { mkdirSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { invocation, register } from '../../../hooks/codex/orchestra/register.ts';
import type { Hook } from '../../../hooks/codex/session/read-hook.ts';
import { handleEvent } from '../../../hooks/codex/session/run-hook.ts';
import { codexRuntime } from '../../../hooks/shared/store/layout/machine-store.ts';
import { type Lab, makeLab } from '../fixtures/make-lab.ts';

const META = '_meta';
const TURN = 'x-codex-turn-metadata';
// The transcript Codex names in a session under --ephemeral.
const EPHEMERAL: unknown = JSON.parse('null');

test('requires a matching turn, tool, call, project and arguments from the hook', (t) => {
  const lab = makeLab(t);
  const root = join(lab.codex, 'plugins/cache/yapus/orchestra/1');
  const runtime = codexRuntime(lab.env, 'test');
  const args = { role: 'diff-reviewer', criteria: 'check' };
  const input = {
    tool_input: args, tool_name: 'mcp__yapus_orchestra__start', model: 'isolated',
    tool_use_id: 'call_1', turn_id: 'a', transcript_path: join(lab.codex, 'sessions/test'),
  };
  const env = { ...lab.env, PLUGIN_ROOT: root };
  const host = join(lab.root, 'app/codex');
  const hook: Hook = {
    input, env: { ...env, CODEX_APP_RUNTIME_CLI_PATH: host }, root, runtime,
    plugin: 'orchestra', initial: lab.cwd, home: lab.root,
    session: 'test', version: '1', dependencies: [], event: 'PreToolUse',
  };
  const turn = {
    model: 'isolated', thread_id: 'test', session_id: 'test', turn_id: 'a',
    workspaces: { [lab.cwd]: {} }, reasoning_effort: 'medium',
    sandbox_mode: 'read-only',
  };
  const metadata = {
    sessionId: 'test', threadId: 'test', callId: 'call_1', plugin_id: 'orchestra@yapus',
    [TURN]: turn,
  };
  const params = { name: 'start', arguments: args, [META]: metadata };

  mkdirSync(root, { recursive: true });
  assert.throws(() => invocation(params, env), /No matching/);
  assert.match(JSON.stringify(register(hook)), /Missing Orchestra/);
  handleEvent({ ...hook, event: 'SessionStart' });
  handleEvent({ ...hook, event: 'UserPromptSubmit' });
  register(hook);
  assert.equal(invocation(params, env).mode, 'read-only');
  // The stdio server's environment holds no CODEX_HOME.
  const served = invocation(params, { ...env, CODEX_HOME: undefined });

  assert.deepEqual([served.runtime, served.env.CODEX_HOME], [runtime, realpathSync(lab.codex)]);
  assert.equal(invocation({ ...params, desktopCli: '/other/codex' }, env).desktopCli, host);
  assert.throws(() => invocation({ ...params, name: 'cancel' }, env), /Mismatched/);
  assert.throws(() => invocation({ ...params, arguments: { ...args, call: 'call_1' } }, env));
  const meta = { ...metadata, [TURN]: { ...turn, workspaces: { [lab.root]: {} } } };

  assert.throws(() => invocation({ ...params, [META]: meta }, env), /Mismatched/);
  const compact = { ...hook, event: 'SessionStart', input: { source: 'compact' } };

  handleEvent(compact);
  assert.throws(() => invocation(params, env), /Mismatched/);
  assert.match(JSON.stringify(register({ ...hook, input: { ...input, turn_id: 'b' } })),
    /Missing Orchestra/);
  assert.equal(register(hook), undefined);
  assert.equal(invocation(params, env).mode, 'read-only');
  handleEvent({ ...hook, event: 'SessionStart' });
  assert.throws(() => invocation(params, env), /Mismatched/);
  assert.match(JSON.stringify(register(hook)), /Missing Orchestra/);
});

test('a Claude start alone keeps the login folder and the proxies that carry no login', (t) => {
  const lab = makeLab(t);
  const root = join(lab.codex, 'plugins/cache/yapus/orchestra/1');
  const session = {
    CLAUDE_CONFIG_DIR: '/work/claude', HTTPS_PROXY: 'http://proxy.invalid:8080',
    NO_PROXY: '127.0.0.1', NODE_EXTRA_CA_CERTS: '/work/ca.pem',
  };
  const env = { ...lab.env, PLUGIN_ROOT: root, ...session,
    HTTP_PROXY: 'http://name:word@proxy.invalid', ANTHROPIC_API_KEY: 'test' };
  const turn = {
    model: 'isolated', thread_id: 'test', session_id: 'test', turn_id: 'a',
    workspaces: { [lab.cwd]: {} }, reasoning_effort: 'medium', sandbox_mode: 'read-only',
  };
  const start = (role: string) => {
    const args = { role, criteria: 'check' };
    const hook: Hook = {
      input: {
        tool_input: args, tool_name: 'mcp__yapus_orchestra__start', model: 'isolated',
        tool_use_id: role, turn_id: 'a', transcript_path: join(lab.codex, 'sessions/test'),
      }, env, root, runtime: codexRuntime(lab.env, 'test'), plugin: 'orchestra',
      initial: lab.cwd, home: lab.root, session: 'test', version: '1', dependencies: [],
      event: 'PreToolUse',
    };

    handleEvent({ ...hook, event: 'SessionStart' });
    handleEvent({ ...hook, event: 'UserPromptSubmit' });
    assert.equal(register(hook), undefined);

    // The stdio server's environment holds none of the session's own variables.
    return invocation({ name: 'start', arguments: args, [META]: {
      sessionId: 'test', threadId: 'test', callId: role, plugin_id: 'orchestra@yapus',
      [TURN]: turn,
    } }, { ...lab.env, PLUGIN_ROOT: root }).claudeEnv;
  };

  mkdirSync(root, { recursive: true });
  assert.deepEqual(start('claude'), session);
  assert.equal(start('reader'), undefined);
});

interface Spelling {
  readonly root: string;
  readonly transcript: unknown;
  readonly workspace: string;
}

// The plugin root, transcript and workspace are spelled as the client may report them.
function registered(lab: Lab, spelling: Spelling) {
  const { root, transcript, workspace } = spelling;
  const input = {
    tool_input: {}, tool_name: 'mcp__yapus_orchestra__status', model: 'isolated',
    tool_use_id: 'call_1', turn_id: 'a', transcript_path: transcript,
  };
  const env = { ...lab.env, PLUGIN_ROOT: root };
  const hook: Hook = {
    input, env, root, runtime: codexRuntime(lab.env, 'test'),
    plugin: 'orchestra', initial: lab.cwd, home: lab.root,
    session: 'test', version: '1', dependencies: [], event: 'PreToolUse',
  };
  const turn = {
    model: 'isolated', thread_id: 'test', session_id: 'test', turn_id: 'a',
    workspaces: { [workspace]: {} }, reasoning_effort: 'medium',
    sandbox_mode: 'read-only',
  };
  const params = { name: 'status', arguments: {}, [META]: {
    sessionId: 'test', threadId: 'test', callId: 'call_1', plugin_id: 'orchestra@yapus',
    [TURN]: turn,
  } };

  mkdirSync(join(lab.codex, 'plugins/cache/yapus/orchestra/1'), { recursive: true });
  mkdirSync(join(lab.codex, 'sessions'));
  writeFileSync(join(lab.codex, 'sessions/test.jsonl'), '');
  symlinkSync(lab.codex, join(lab.root, 'linked-codex'));
  handleEvent({ ...hook, event: 'SessionStart' });
  handleEvent({ ...hook, event: 'UserPromptSubmit' });

  return { denial: register(hook), call: () => invocation(params, env) };
}

test('refuses a tool of a session that keeps no transcript and names that as the cause', (t) => {
  const lab = makeLab(t);
  const { denial } = registered(lab, {
    root: join(lab.codex, 'plugins/cache/yapus/orchestra/1'), transcript: EPHEMERAL,
    workspace: lab.cwd,
  });

  assert.match(JSON.stringify(denial), /"deny".*keeps no transcript.*without --ephemeral/);
});

test('registers a plugin root reached through a symlink by its real path', (t) => {
  const lab = makeLab(t);
  const linked = join(lab.root, 'linked-codex');
  const { denial, call } = registered(lab, {
    root: join(linked, 'plugins/cache/yapus/orchestra/1'),
    transcript: join(linked, 'sessions/test.jsonl'), workspace: lab.cwd,
  });

  assert.equal(denial, undefined);
  assert.equal(call().plugin, join(lab.codex, 'plugins/cache/yapus/orchestra/1'));
});

test('records the real profile when the root and transcript are spelled apart', (t) => {
  const lab = makeLab(t);
  const { denial, call } = registered(lab, {
    root: join(lab.root, 'linked-codex/plugins/cache/yapus/orchestra/1'),
    transcript: join(lab.codex, 'sessions/test.jsonl'), workspace: lab.cwd,
  });

  assert.equal(denial, undefined);
  assert.equal(call().profile, lab.codex);
});

test('accepts a client workspace that names the project through a symlink', (t) => {
  const lab = makeLab(t);
  const workspace = join(lab.root, 'linked-project');

  symlinkSync(lab.cwd, workspace);
  const { call } = registered(lab, {
    root: join(lab.codex, 'plugins/cache/yapus/orchestra/1'),
    transcript: join(lab.codex, 'sessions/test.jsonl'), workspace,
  });

  assert.equal(call().initial, lab.cwd);
});

test('never carries a turn from another session start into compact', (t) => {
  const lab = makeLab(t);
  const hook: Hook = {
    runtime: lab.root, env: lab.env, home: lab.root, root: lab.root, initial: lab.cwd,
    plugin: 'orchestra', version: '1', session: 'test', dependencies: [],
    event: 'SessionStart', input: { source: 'compact' },
  };
  const reject = (start: Hook) => {
    handleEvent({ ...hook, input: { source: 'startup' } });
    handleEvent({ ...hook, event: 'UserPromptSubmit', input: { turn_id: 'a' } });
    handleEvent(start);
    handleEvent(hook);
    const denied = register({ ...hook, event: 'PreToolUse', input: {
      tool_name: 'mcp__yapus_orchestra__status', turn_id: 'a', tool_input: {},
    } });

    assert.match(JSON.stringify(denied), /Missing Orchestra/);
  };

  reject({ ...hook, version: '2' });
  reject({ ...hook, initial: lab.root });
  reject({ ...hook, input: { source: 'resume' } });
  reject({ ...hook, input: { source: 'compact', agent_id: 'child' } });
  reject({ ...hook, input: { source: 'compact', turn_id: 'b' } });
});
