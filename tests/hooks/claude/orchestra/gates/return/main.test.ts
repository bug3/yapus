import assert from 'node:assert/strict';
import { existsSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { spawnWithInput } from '../../../../../../hooks/shared/spawn/spawn-with-input.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';
import { makeStateDirs } from '../../../../../helpers/state/make-state-dirs.ts';

const HOOKS = join(import.meta.dirname, '..', '..', '..', '..', '..', '..', 'hooks');
const MAIN = join(HOOKS, 'claude', 'orchestra', 'gates', 'return', 'main.ts');
const RUN_SH = join(HOOKS, 'run.sh');
const SUBPROCESS_TIMEOUT_MS = 10000;
const PLUGIN = { plugin: 'orchestra', origin: 'inline' } as const;
const FIELDS = { session_id: 's1', agent_type: 'orchestra:reader' };
const META_FILE = 'agent-a1.meta.json';
const MISSING_LINE = 'yapus orchestra return: agent_type, last_assistant_message or '
  + 'stop_hook_active is missing; the stop is blocked\n';
const RELATIVE_CONFIG = '.claude';
const RELATIVE_LINE = `yapus orchestra return: the configuration directory ${ RELATIVE_CONFIG } `
  + 'is not an absolute path; set CLAUDE_CONFIG_DIR, or HOME when it is unset, to an absolute '
  + 'path\n';

test('exits 0 with no output for a return within the cap', (t) => {
  const hookRun = runHook(t, { ...FIELDS, last_assistant_message: 'DONE' });

  assert.deepEqual([hookRun.status, hookRun.stdout, hookRun.stderr], [0, '', '']);
});

test('exits 2 and tells the subagent to shorten a first return over the cap', (t) => {
  const hookRun = runHook(t, { ...FIELDS, last_assistant_message: 'a'.repeat(12001) });

  assert.equal(hookRun.status, 2);
  assert.match(hookRun.stderr, /^yapus orchestra return: the return has 12001 characters/);
});

test('exits 2 and tells a runner to wait for the command it started', (t) => {
  const transcriptPath = join(makeTempDir(t), 'agent-a1.jsonl');
  const call = { type: 'tool_use', id: 'toolu_1', name: 'Bash' };
  const content = 'one\nCommand was moved to the background (ID: b1) after running for 180s.';
  const result = { type: 'tool_result', tool_use_id: 'toolu_1', content };

  writeFileSync(transcriptPath, [
    JSON.stringify({ type: 'assistant', message: { content: [call] } }),
    JSON.stringify({ type: 'user', message: { content: [result] } }),
  ].join('\n'));

  const hookRun = runHook(t, {
    ...FIELDS,
    agent_type: 'orchestra:runner',
    agent_transcript_path: transcriptPath,
    last_assistant_message: 'It still runs.',
    background_tasks: [{
      id: 'b1', type: 'shell', status: 'running', command: 'sleep 200\necho "EXIT=$?"',
    }],
  });

  assert.deepEqual([hookRun.status, hookRun.stdout, hookRun.stderr], [
    2,
    '',
    '`sleep 200\necho "EXIT=$?"` still runs in the background; wait until it has ended, do not '
      + 'start it again, then return the report of every command\n',
  ]);
});

test('exits 0 with no output and no row for the stop of a workflow agent', (t) => {
  const tempDir = makeTempDir(t);

  writeFileSync(
    join(tempDir, META_FILE),
    '{"agentType":"orchestra:reader","spawnDepth":1,"inWorkflowRun":true}',
  );
  const { stateDirectory, env } = makeStateDirs(t, PLUGIN);
  const hookRun = runStopWithoutMessage(tempDir, env);

  assert.deepEqual([hookRun.status, hookRun.stdout, hookRun.stderr], [0, '', '']);
  assert.deepEqual([readdirSync(tempDir), existsSync(stateDirectory)], [[META_FILE], false]);
});

test('exits 2 with no row for a stop without a message whose meta file names no workflow', (t) => {
  const tempDir = makeTempDir(t);

  writeFileSync(join(tempDir, META_FILE), '{"agentType":"orchestra:reader","spawnDepth":1}');
  const { stateDirectory, env } = makeStateDirs(t, PLUGIN);
  const hookRun = runStopWithoutMessage(tempDir, env);

  assert.deepEqual([hookRun.status, hookRun.stderr], [2, MISSING_LINE]);
  assert.deepEqual([readdirSync(tempDir), existsSync(stateDirectory)], [[META_FILE], false]);
});

test('exits 2 with no row for a stop without a message that has no meta file', (t) => {
  const tempDir = makeTempDir(t);
  const { stateDirectory, env } = makeStateDirs(t, PLUGIN);
  const hookRun = runStopWithoutMessage(tempDir, env);

  assert.deepEqual([hookRun.status, hookRun.stderr], [2, MISSING_LINE]);
  assert.deepEqual([readdirSync(tempDir), existsSync(stateDirectory)], [[], false]);
});

test('exits 0 naming a data dir that names no plugin and writes no row', (t) => {
  const tempDir = makeTempDir(t);
  const { stateDirectory, env } = makeStateDirs(t, PLUGIN);
  const hookRun = spawnWithInput(process.execPath, [MAIN], {
    cwd: tempDir,
    encoding: 'utf8',
    env: { ...env, HOME: tempDir, TMPDIR: tempDir, CLAUDE_PLUGIN_DATA: tempDir },
    input: JSON.stringify({ ...FIELDS, last_assistant_message: 'DONE' }),
    timeout: SUBPROCESS_TIMEOUT_MS,
  });

  assert.deepEqual([hookRun.status, hookRun.stdout], [0, '']);
  assert.match(
    hookRun.stderr,
    /^yapus orchestra return: the plugin data directory [^\n]* is not named [^\n]*\n$/u,
  );
  assert.deepEqual([readdirSync(tempDir), existsSync(stateDirectory)], [[], false]);
});

test('exits 0 for a fork past the cap on its retry under a relative config directory', (t) => {
  const { tempDir, stateDirectory, hookRun } = runUnderRelativeConfig(t, {
    session_id: 's1',
    agent_type: 'fork',
    last_assistant_message: 'a'.repeat(12001),
    stop_hook_active: true,
  });

  assert.deepEqual([hookRun.status, hookRun.stdout, hookRun.stderr], [0, '', RELATIVE_LINE]);
  assert.deepEqual([readdirSync(tempDir), existsSync(stateDirectory)], [[], false]);
});

test('exits 2 for a first return past the cap under a relative config directory', (t) => {
  const { hookRun } = runUnderRelativeConfig(t, {
    ...FIELDS,
    last_assistant_message: 'a'.repeat(12001),
  });

  assert.equal(hookRun.status, 2);
  assert.match(
    hookRun.stderr,
    new RegExp(`^${ RELATIVE_LINE }yapus orchestra return: the return has 12001 characters`, 'u'),
  );
});

test('exits 0 for the stop of a workflow agent under a relative config directory', (t) => {
  const tempDir = makeTempDir(t);

  writeFileSync(
    join(tempDir, META_FILE),
    '{"agentType":"orchestra:reader","spawnDepth":1,"inWorkflowRun":true}',
  );
  const { env } = makeStateDirs(t, PLUGIN);
  const hookRun = runStopWithoutMessage(tempDir, { ...env, CLAUDE_CONFIG_DIR: RELATIVE_CONFIG });

  assert.deepEqual([hookRun.status, hookRun.stdout, hookRun.stderr], [0, '', RELATIVE_LINE]);
  assert.deepEqual(readdirSync(tempDir), [META_FILE]);
});

test('exits 0 through the bash entry point for a return within the cap', (t) => {
  const tempDir = makeTempDir(t);
  const entryRun = spawnWithInput('bash', [RUN_SH, 'claude/orchestra/gates/return'], {
    cwd: tempDir,
    encoding: 'utf8',
    env: { ...makeStateDirs(t, PLUGIN).env, HOME: tempDir, TMPDIR: tempDir },
    input: JSON.stringify({ ...FIELDS, last_assistant_message: 'DONE' }),
    timeout: SUBPROCESS_TIMEOUT_MS,
  });

  assert.deepEqual([entryRun.status, entryRun.stderr], [0, '']);
});

// In the test's own directory, with HOME, TMPDIR and the plugin data
// directory there, so the hook writes nothing into the repository.
function runHook(t: TestContext, fields: object) {
  const tempDir = makeTempDir(t);

  return spawnWithInput(process.execPath, [MAIN], {
    cwd: tempDir,
    encoding: 'utf8',
    env: { ...makeStateDirs(t, PLUGIN).env, HOME: tempDir, TMPDIR: tempDir },
    input: JSON.stringify(fields),
    timeout: SUBPROCESS_TIMEOUT_MS,
  });
}

// With CLAUDE_CONFIG_DIR relative, which makes the state directory invalid,
// and the test's own directory as the hook's directory, where a write under
// the relative path would land.
function runUnderRelativeConfig(t: TestContext, fields: object) {
  const tempDir = makeTempDir(t);
  const { stateDirectory, env } = makeStateDirs(t, PLUGIN);
  const hookRun = spawnWithInput(process.execPath, [MAIN], {
    cwd: tempDir,
    encoding: 'utf8',
    env: { ...env, HOME: tempDir, TMPDIR: tempDir, CLAUDE_CONFIG_DIR: RELATIVE_CONFIG },
    input: JSON.stringify(fields),
    timeout: SUBPROCESS_TIMEOUT_MS,
  });

  return { tempDir, stateDirectory, hookRun };
}

// The stop Claude Code 2.1.330 sends for a workflow agent: no last message,
// and a transcript path whose meta file is META_FILE in the same directory.
function runStopWithoutMessage(tempDir: string, env: NodeJS.ProcessEnv) {
  return spawnWithInput(process.execPath, [MAIN], {
    cwd: tempDir,
    encoding: 'utf8',
    env: { ...env, HOME: tempDir, TMPDIR: tempDir },
    input: JSON.stringify({
      ...FIELDS,
      agent_id: 'a1',
      agent_transcript_path: join(tempDir, 'agent-a1.jsonl'),
    }),
    timeout: SUBPROCESS_TIMEOUT_MS,
  });
}
