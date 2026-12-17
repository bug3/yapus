import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';
import { makeStateDirs } from '../../../../../helpers/state/make-state-dirs.ts';
import { makeAfkRun } from '../../../shared/afk/helpers/make-afk-run.ts';

const HOOKS = join(import.meta.dirname, '..', '..', '..', '..', '..', '..', 'hooks');
const RUN_SH = join(HOOKS, 'run.sh');
const SUBPROCESS_TIMEOUT_MS = 10000;
const PLUGIN = { plugin: 'autonomia', origin: 'inline' } as const;
const PUSH = { tool_name: 'Bash', tool_input: { command: 'git push' } };
const HOUR_MS = 60 * 60 * 1000;
const PAST_DEADLINE = 'the run\'s time limit has passed; end your turn, and the run ends with its '
  + 'report';

test('denies a push in a run through the bash entry point as JSON at exit 0', (t) => {
  const run = makeAfkRun(t);
  const hookRun = runHook(run.env, {
    hook_event_name: 'PreToolUse',
    session_id: run.sessionId,
    cwd: run.projectRoot,
    ...PUSH,
  });
  const output: unknown = JSON.parse(hookRun.stdout);

  assert.deepEqual([hookRun.status, hookRun.stderr], [0, '']);
  assert.partialDeepStrictEqual(output, {
    hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny' },
  });
});

test('answers a permission prompt in its own shape', (t) => {
  const run = makeAfkRun(t);
  const hookRun = runHook(run.env, {
    hook_event_name: 'PermissionRequest',
    session_id: run.sessionId,
    cwd: run.projectRoot,
    tool_name: 'Bash',
    tool_input: { command: 'git status' },
  });

  assert.deepEqual([hookRun.status, hookRun.stdout, hookRun.stderr], [
    0,
    '{"hookSpecificOutput":{"hookEventName":"PermissionRequest","decision":{"behavior":"allow"}}}\n',
    '',
  ]);
});

test('exits 0 with no output outside a run', (t) => {
  const hookRun = runHook(makeStateDirs(t, PLUGIN).env, {
    hook_event_name: 'PreToolUse',
    session_id: 's1',
    ...PUSH,
  });

  assert.deepEqual([hookRun.status, hookRun.stdout, hookRun.stderr], [0, '', '']);
});

// A call that does not open with its session id passes the shell step to
// Node outside a run.
test('exits 2 naming the cause on stderr when stdin is no tool call', (t) => {
  const hookRun = runHook(makeStateDirs(t, PLUGIN).env, {
    hook_event_name: 'PreToolUse',
    session_id: 's1',
  });

  assert.deepEqual([hookRun.status, hookRun.stdout], [2, '']);
  assert.match(hookRun.stderr, /^yapus autonomia afk door: stdin is not a PreToolUse /u);
});

test('exits 2 naming the cause on stderr when the hook crashes', (t) => {
  const tempDir = makeTempDir(t);
  const file = join(tempDir, 'file');

  // A configuration directory below a file makes the state's read throw
  // ENOTDIR.
  writeFileSync(file, '');
  const hookRun = runHook({ ...makeStateDirs(t, PLUGIN).env, CLAUDE_CONFIG_DIR: file }, {
    hook_event_name: 'PreToolUse',
    session_id: 's1',
    ...PUSH,
  });

  assert.equal(hookRun.status, 2);
  assert.match(hookRun.stderr, /^yapus autonomia afk door: crashed: /u);
});

test('denies a call as JSON at exit 0 while a run is active and no state is found', (t) => {
  const { pluginDataDir, env } = makeStateDirs(t, PLUGIN);

  writeFileSync(join(pluginDataDir, 'afk-active'), '');

  const hookRun = runHook(
    { ...env, CLAUDE_CONFIG_DIR: '', HOME: '' },
    { hook_event_name: 'PreToolUse', session_id: 's1', ...PUSH },
  );

  assert.deepEqual([hookRun.status, hookRun.stderr], [0, '']);
  assert.partialDeepStrictEqual(JSON.parse(hookRun.stdout), {
    hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny' },
  });
});

test('denies a call as JSON at exit 0 while a run is active and the state is invalid', (t) => {
  const pluginDataDir = makeTempDir(t);

  writeFileSync(join(pluginDataDir, 'afk-active'), '');

  const hookRun = runHook(
    { ...makeStateDirs(t, PLUGIN).env, CLAUDE_PLUGIN_DATA: pluginDataDir },
    { hook_event_name: 'PreToolUse', session_id: 's1', ...PUSH },
  );

  assert.deepEqual([hookRun.status, hookRun.stderr], [0, '']);
  assert.partialDeepStrictEqual(JSON.parse(hookRun.stdout), {
    hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny' },
  });
});

test('judges a call of the run the marker names under another configuration directory', (t) => {
  const run = makeAfkRun(t);

  writeFileSync(join(run.pluginDataDir, 'afk-active'), `${ run.dataDir }\n`);

  const hookRun = runHook(
    { ...run.env, CLAUDE_CONFIG_DIR: join(makeTempDir(t), '.claude') },
    { hook_event_name: 'PreToolUse', session_id: run.sessionId, cwd: run.projectRoot, ...PUSH },
  );

  assert.deepEqual([hookRun.status, hookRun.stderr], [0, '']);
  assert.partialDeepStrictEqual(JSON.parse(hookRun.stdout), {
    hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny' },
  });
});

for (const [name, text] of [
  ['an empty marker', ''],
  ['a marker naming a relative directory', 'state\n'],
  ['a marker naming a missing directory', '/absent/.yapus/state/inline\n'],
] as const) {
  test(`denies a call as JSON at exit 0 for ${ name }`, (t) => {
    const { pluginDataDir, env } = makeStateDirs(t, PLUGIN);
    const marker = join(pluginDataDir, 'afk-active');

    writeFileSync(marker, text);

    const hookRun = runHook(env, { hook_event_name: 'PreToolUse', session_id: 's1', ...PUSH });
    const output: unknown = JSON.parse(hookRun.stdout);

    assert.deepEqual([hookRun.status, hookRun.stderr], [0, '']);
    assert.partialDeepStrictEqual(output, {
      hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny' },
    });
    assert.ok(JSON.stringify(output).includes(`remove ${ marker } when no /afk run is active`));
  });
}

test('exits 0 with no output for a session with no run in the directory the marker names', (t) => {
  const { pluginDataDir, env } = makeStateDirs(t, PLUGIN);

  writeFileSync(join(pluginDataDir, 'afk-active'), `${ makeTempDir(t) }\n`);

  const hookRun = runHook(
    { ...env, CLAUDE_CONFIG_DIR: '', HOME: '' },
    { hook_event_name: 'PreToolUse', session_id: 's1', ...PUSH },
  );

  assert.deepEqual([hookRun.status, hookRun.stdout, hookRun.stderr], [0, '', '']);
});

test('exits 2 naming a data dir that names no plugin', (t) => {
  const hookRun = runHook(
    { ...makeStateDirs(t, PLUGIN).env, CLAUDE_PLUGIN_DATA: makeTempDir(t) },
    { hook_event_name: 'PreToolUse', session_id: 's1', ...PUSH },
  );

  assert.deepEqual([hookRun.status, hookRun.stdout], [2, '']);
  assert.match(
    hookRun.stderr,
    /^yapus autonomia afk door: the plugin data directory [^\n]* is not named /u,
  );
});

// The marker is gone, as after the end of another session's run removed it
// while this run was past its deadline, and the run's state lies in the
// profile alone, beside the legacy directory the activation left. The call
// opens with its session id, as Claude Code writes it, so the shell step
// reaches its search of the state directories.
test('denies a call of a run past its deadline whose state lies in the shared store', (t) => {
  const run = makeAfkRun(t, {
    state: { deadline: new Date(Date.now() - HOUR_MS).toISOString() },
  });
  const store = makeSharedStore(t, String(run.env.CLAUDE_CONFIG_DIR));
  const state = `${ run.sessionId }_afk.json`;

  renameSync(join(run.dataDir, 'sessions', state), join(store.sessions, state));

  const hookRun = runHook(
    { ...run.env, HOME: store.home },
    { session_id: run.sessionId, hook_event_name: 'PreToolUse', cwd: run.projectRoot, ...PUSH },
  );

  assert.deepEqual([hookRun.status, hookRun.stderr, hookRun.stdout], [0, '', `${ JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: PAST_DEADLINE,
    },
  }) }\n`]);
});

test('exits 0 with no output outside a run while a shared store is active', (t) => {
  const { configDirectory, env } = makeStateDirs(t, PLUGIN);
  const store = makeSharedStore(t, configDirectory);
  const hookRun = runHook({ ...env, HOME: store.home }, {
    session_id: 's1',
    hook_event_name: 'PreToolUse',
    ...PUSH,
  });

  assert.deepEqual([hookRun.status, hookRun.stdout, hookRun.stderr], [0, '', '']);
});

// A home whose pointer names the configuration directory as the one whose
// shared store is active, with the sessions directory of the inline origin's
// state in that store.
function makeSharedStore(t: TestContext, configDirectory: string) {
  const home = realpathSync(makeTempDir(t));
  const sessions = join(home, '.yapus', 'profiles', 'p1', '.yapus', 'state', 'inline', 'sessions');

  // The pointer names the configuration by its real path, as an activation
  // writes it.
  const config = realpathSync(configDirectory);

  mkdirSync(sessions, { recursive: true });
  writeFileSync(
    join(home, '.yapus', 'active.json'),
    JSON.stringify({ format: 1, id: 'p1', config, origin: 'inline' }),
  );

  return { home, sessions };
}

function runHook(env: NodeJS.ProcessEnv, fields: object) {
  return spawnSync('bash', [RUN_SH, 'claude/autonomia/afk/door'], {
    cwd: import.meta.dirname,
    encoding: 'utf8',
    env,
    input: JSON.stringify(fields),
    timeout: SUBPROCESS_TIMEOUT_MS,
  });
}
