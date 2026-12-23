import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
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

test('writes the verdict row through the bash entry point and exits 0 with no output', (t) => {
  const run = makeAfkRun(t);
  const recordPath = join(run.state.runDirectory, 'record.jsonl');

  writeFileSync(
    recordPath,
    '{"n":1,"time":"t","kind":"judge","item":"F1","diff":"/d","hash":"h"}\n'
      + '{"n":2,"time":"t","kind":"judge-agent","item":"F1","agentId":"a1"}\n',
  );
  const hookRun = runHook(run.env, {
    session_id: run.sessionId,
    agent_id: 'a1',
    agent_type: 'orchestra:diff-reviewer',
    last_assistant_message: 'DONE\nAPPROVE',
  });
  const lines = readFileSync(recordPath, 'utf8').trim().split('\n');

  assert.deepEqual([hookRun.status, hookRun.stdout, hookRun.stderr], [0, '', '']);
  assert.match(lines[2] ?? '', /^\{"n":3,"time":"[^"]+","kind":"verdict","item":"F1",/u);
});

test('writes the verdict row of the run the marker names under another configuration', (t) => {
  const run = makeAfkRun(t);
  const recordPath = join(run.state.runDirectory, 'record.jsonl');

  writeFileSync(join(run.pluginDataDir, 'afk-active'), `${ run.dataDir }\n`);
  writeFileSync(
    recordPath,
    '{"n":1,"time":"t","kind":"judge","item":"F1","diff":"/d","hash":"h"}\n'
      + '{"n":2,"time":"t","kind":"judge-agent","item":"F1","agentId":"a1"}\n',
  );
  const hookRun = runHook({ ...run.env, CLAUDE_CONFIG_DIR: join(makeTempDir(t), '.claude') }, {
    session_id: run.sessionId,
    agent_id: 'a1',
    agent_type: 'orchestra:diff-reviewer',
    last_assistant_message: 'DONE\nAPPROVE',
  });
  const lines = readFileSync(recordPath, 'utf8').trim().split('\n');

  assert.deepEqual([hookRun.status, hookRun.stdout, hookRun.stderr], [0, '', '']);
  assert.match(lines[2] ?? '', /^\{"n":3,"time":"[^"]+","kind":"verdict","item":"F1",/u);
});

test('exits 0 with no output for a reviewer outside a run', (t) => {
  const hookRun = runHook(makeStateDirs(t, PLUGIN).env, {
    session_id: 's1',
    agent_id: 'a1',
    last_assistant_message: 'DONE\nAPPROVE',
  });

  assert.deepEqual([hookRun.status, hookRun.stdout, hookRun.stderr], [0, '', '']);
});

test('exits 0 naming the cause on stderr when the hook crashes', (t) => {
  const tempDir = makeTempDir(t);
  const file = join(tempDir, 'file');

  // A home below a file makes the state's read throw ENOTDIR.
  writeFileSync(file, '');
  const hookRun = runHook({ ...makeStateDirs(t, PLUGIN).env, HOME: file }, {
    session_id: 's1',
    agent_id: 'a1',
    last_assistant_message: 'DONE\nAPPROVE',
  });

  assert.equal(hookRun.status, 0);
  assert.match(hookRun.stderr, /^yapus autonomia afk verdict: crashed: /u);
});

test('exits 0 naming a data dir that names no plugin', (t) => {
  const hookRun = runHook(
    { ...makeStateDirs(t, PLUGIN).env, CLAUDE_PLUGIN_DATA: makeTempDir(t) },
    { session_id: 's1', agent_id: 'a1', last_assistant_message: 'DONE\nAPPROVE' },
  );

  assert.deepEqual([hookRun.status, hookRun.stdout], [0, '']);
  assert.match(
    hookRun.stderr,
    /^yapus autonomia afk verdict: the plugin data directory [^\n]* is not named /u,
  );
});

function runHook(env: NodeJS.ProcessEnv, fields: object) {
  return spawnWithInput('bash', [RUN_SH, 'claude/autonomia/afk/verdict'], {
    cwd: import.meta.dirname,
    encoding: 'utf8',
    env,
    input: JSON.stringify(fields),
    timeout: SUBPROCESS_TIMEOUT_MS,
  });
}
