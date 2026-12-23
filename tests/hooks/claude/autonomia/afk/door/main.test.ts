import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { spawnWithInput } from '../../../../../../hooks/shared/spawn/spawn-with-input.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';
import { makeStateDirs } from '../../../../../helpers/state/make-state-dirs.ts';
import { makeAfkRun } from '../../../shared/afk/helpers/make-afk-run.ts';

const HOOKS = join(import.meta.dirname, '..', '..', '..', '..', '..', '..', 'hooks');
const RUN_SH = join(HOOKS, 'run.sh');
const SUBPROCESS_TIMEOUT_MS = 10000;
const PLUGIN = { plugin: 'autonomia', origin: 'inline' } as const;
const PUSH = { tool_name: 'Bash', tool_input: { command: 'git push' } };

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

  // A home below a file makes the state's read throw ENOTDIR.
  writeFileSync(file, '');
  const hookRun = runHook({ ...makeStateDirs(t, PLUGIN).env, HOME: file }, {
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

function runHook(env: NodeJS.ProcessEnv, fields: object) {
  return spawnWithInput('bash', [RUN_SH, 'claude/autonomia/afk/door'], {
    cwd: import.meta.dirname,
    encoding: 'utf8',
    env,
    input: JSON.stringify(fields),
    timeout: SUBPROCESS_TIMEOUT_MS,
  });
}
