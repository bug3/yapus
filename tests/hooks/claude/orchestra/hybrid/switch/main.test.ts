import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { recordAgentRow } from '../../../../../../hooks/claude/orchestra/record-agent-row.ts';
import { makeCodex } from '../../../../../helpers/codex/make-codex.ts';
import { makeStateDirs } from '../../../../../helpers/state/make-state-dirs.ts';

const HOOKS = join(import.meta.dirname, '../../../../../../hooks');
const MAIN = join(HOOKS, 'claude/orchestra/hybrid/switch/main.ts');
const PLUGIN = { plugin: 'orchestra', origin: 'inline' } as const;

test('keeps a session on over a global off even when Codex is blocked', (t) => {
  const { pluginDataDir, stateDirectory, env } = makeStateDirs(t, PLUGIN);
  const { bin } = makeCodex(t, { account: 'signed-out' });
  const options = { env: { ...env, PATH: bin }, encoding: 'utf8', timeout: 10000 } as const;
  const args = [MAIN, pluginDataDir, 's1'];
  const session = join(stateDirectory, 'sessions', 's1', 'orchestra', 'hybrid');
  const global = join(stateDirectory, 'global', 'orchestra', 'hybrid');
  const on = spawnSync(process.execPath, [...args, 'on'], options);
  const off = spawnSync(process.execPath, [...args, 'off', '--global'], options);
  const show = spawnSync(process.execPath, args, options);

  assert.deepEqual([on.status, off.status, show.status], [0, 0, 0]);
  assert.equal(on.stdout, `wrote ${ session }; this session's hybrid mode is on (session)\n`
    + 'Codex is not signed in; run codex login\n'
    + 'The mode waits for Codex: turn it on again once Codex is back.\n'
    + 'What Codex is given and what it opens go to OpenAI.\n');
  assert.equal(off.stdout, `wrote ${ global }; this session's hybrid mode is on (session)\n`);
  assert.equal(show.stdout, 'hybrid: on (session)\nCodex is not signed in; run codex login\n');
});

test('names the bug hunt switch at on, and only while the hunt is off', (t) => {
  const { pluginDataDir, stateDirectory, env } = makeStateDirs(t, PLUGIN);
  const { bin } = makeCodex(t);
  const options = { env: { ...env, PATH: bin }, encoding: 'utf8', timeout: 10000 } as const;
  const args = [MAIN, pluginDataDir, 's1', 'on'];
  const off = spawnSync(process.execPath, args, options);

  mkdirSync(join(stateDirectory, 'global', 'orchestra'), { recursive: true });
  writeFileSync(join(stateDirectory, 'global', 'orchestra', 'bug-hunt'), 'on');

  const on = spawnSync(process.execPath, args, options);

  assert.match(off.stdout, /2026-12-26T22:57Z\nWhat Codex is given and what it opens go to OpenAI\.\nThe bug hunt is off; \/orchestra:bug-hunt on /u);
  assert.match(on.stdout, /go to OpenAI\.\n\nHybrid mode is on/u);
});

test('promises no Codex hunter to a session whose own switch is off', (t) => {
  const { pluginDataDir, env } = makeStateDirs(t, PLUGIN);
  const { bin } = makeCodex(t);
  const options = { env: { ...env, PATH: bin }, encoding: 'utf8', timeout: 10000 } as const;
  const args = [MAIN, pluginDataDir, 's1'];

  spawnSync(process.execPath, [...args, 'off'], options);

  const on = spawnSync(process.execPath, [...args, 'on', '--global'], options);

  assert.match(on.stdout, /this session's hybrid mode is off \(session\)/u);
  assert.match(on.stdout, /go to OpenAI\.\n$/u);
});

test('shows every session by newest use, counting only the last word for each job', (t) => {
  const { pluginDataDir, stateDirectory, env } = makeStateDirs(t, PLUGIN);
  const { bin } = makeCodex(t);
  const job = {
    hook: 'codex', sessionId: 's1', subject: 'orchestra:codex', agentId: 'a1',
    use: 'blind-design', model: 'gpt-6.3-astra', effort: 'high', access: 'read',
    status: 'answered', tokens: 41203, durationMs: 84000,
  } as const;
  const word = {
    hook: 'outcome', sessionId: 's1', subject: 'orchestra:codex', agentId: 'a1',
    use: 'blind-design', outcome: 'changed',
  } as const;

  recordAgentRow(stateDirectory, { ...job, time: 't1' });
  recordAgentRow(stateDirectory, { ...word, time: 't2', outcome: 'wrong' });
  recordAgentRow(stateDirectory, { ...job, time: 't3', agentId: 'a2' });
  recordAgentRow(stateDirectory, { ...job, time: 't4', sessionId: 's2' });
  recordAgentRow(stateDirectory, { ...word, time: 't5', sessionId: 's2', outcome: 'same' });
  recordAgentRow(stateDirectory, { ...job, time: 't6', agentId: 'a3' });
  recordAgentRow(stateDirectory, { ...word, time: 't7', agentId: 'a3' });
  recordAgentRow(stateDirectory, { ...job, time: 't8', agentId: 'a4', use: 'hands' });
  recordAgentRow(stateDirectory, { ...word, time: 't9' });

  const show = spawnSync(process.execPath, [MAIN, pluginDataDir, 's1'], {
    env: { ...env, PATH: bin }, encoding: 'utf8', timeout: 10000,
  });

  assert.equal(show.status, 0, show.stderr);
  assert.equal(show.stdout, 'hybrid: off (default)\n'
    + 'Codex is ready: 19 percent of its weekly limit is used, reset 2026-12-26T22:57Z\n'
    + 'hands: 1 call, 1 not judged\n'
    + 'blind-design: 4 calls, 2 changed, 1 same, 1 not judged\n');
});
