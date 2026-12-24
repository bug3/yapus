import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { settingRequest } from '../../../hooks/codex/orchestra/commands/setting-request.ts';
import { register } from '../../../hooks/codex/orchestra/register.ts';
import { buildMarket } from '../../../hooks/codex/package/build-market.ts';
import type { Hook } from '../../../hooks/codex/session/read-hook.ts';
import { writeRecord } from '../../../hooks/shared/files/write-record.ts';
import { readHybrid } from '../../../hooks/shared/settings/hybrid/read-hybrid.ts';
import { codexRuntime } from '../../../hooks/shared/store/layout/machine-store.ts';
import { fixture } from './fixture.ts';

function setup(t: TestContext) {
  const lab = fixture(t);
  const session = lab.target.sessionId;
  const root = join(lab.root, 'market/plugins/orchestra');
  const runtime = codexRuntime(lab.env, session);
  const hook: Hook = {
    root, runtime, session, initial: lab.cwd, home: lab.env.HOME ?? '', env: lab.env,
    event: 'SessionStart', input: {}, plugin: 'orchestra', version: '1', dependencies: [],
  };
  const active = join(runtime, 'orchestra/active.json');

  buildMarket(join(lab.root, 'market'));
  writeRecord(active, { format: 1, turn: 'turn', initial: lab.cwd });

  function type(prompt: string) {
    settingRequest({ ...hook, event: 'UserPromptSubmit', input: { prompt, turn_id: 'turn' } });
  }

  function run(...args: string[]) {
    return spawnSync(process.execPath, [join(root, 'hooks/codex/orchestra/commands/main.ts'),
      ...args], { cwd: lab.cwd, env: { ...lab.env, CODEX_THREAD_ID: session },
      encoding: 'utf8', timeout: 10000 });
  }

  return { lab, run, type, hook, root };
}

test('the packaged skill shows off, needs a typed choice and consumes it only once', (t) => {
  const { lab, run, type, root, hook } = setup(t);
  const skill = join(root, 'skills/hybrid/SKILL.md');

  assert.match(readFileSync(skill, 'utf8'), /Anthropic/);
  assert.match(run('hybrid').stdout, /"value":"off"/);
  assert.doesNotMatch(JSON.stringify(register(hook)), /discussion-reader/);
  type('explain $orchestra:hybrid on');
  assert.equal(run('hybrid', 'on').status, 2);
  assert.equal(existsSync(lab.log), false);
  type(`[$orchestra:hybrid](${ skill }) on`);
  const enabled = run('hybrid', 'on');

  assert.equal(enabled.status, 0, enabled.stderr);
  assert.match(enabled.stdout, /Anthropic/);
  assert.match(enabled.stdout, /"ready":true/);
  assert.match(JSON.stringify(register(hook)),
    /discussion-reader at the start of a discussion and hold your first question/);
  assert.equal(run('hybrid', 'on').status, 2);
  assert.equal(lab.calls().length, 1);
});

test('a local off wins over a global on and no probe runs while off', (t) => {
  const { run, type, lab } = setup(t);

  type('$orchestra:hybrid off');
  assert.equal(run('hybrid', 'off').status, 0);
  type('$orchestra:hybrid --global on');
  assert.match(run('hybrid', 'on', '--global').stdout, /"value":"off"/);
  assert.partialDeepStrictEqual(readHybrid(lab.target.dataDir, 'another-session'), {
    kind: 'value', value: 'on', source: 'global',
  });
  assert.match(run('status').stdout, /"hybrid":\{"kind":"value","value":"off"/);
  assert.equal(existsSync(lab.log), false);
});

test('a suspended hybrid switch never probes the subscription', (t) => {
  const { run, type, lab } = setup(t);

  type('$orchestra:switch off');
  assert.equal(run('switch', 'off').status, 0);
  type('$orchestra:hybrid on');
  assert.match(run('hybrid', 'on').stdout, /"ready":false/);
  assert.match(run('hybrid').stdout, /"ready":false/);
  assert.equal(existsSync(lab.log), false);
});
