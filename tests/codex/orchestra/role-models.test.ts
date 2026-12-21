import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { dispatch } from '../../../hooks/codex/orchestra/jobs/dispatch.ts';
import { snapshot } from '../../../hooks/codex/orchestra/jobs/ledger.ts';
import { SOURCE } from '../../../hooks/codex/package/resolve-plugins.ts';
import { isRole, roles } from '../../../hooks/codex/orchestra/roles/roles.ts';
import { selectWorker } from '../../../hooks/codex/orchestra/roles/select-worker.ts';
import { writeRecord } from '../../../hooks/shared/files/write-record.ts';
import { codexStateRoot } from '../../../hooks/shared/store/layout/machine-store.ts';
import { makeLab } from '../fixtures/make-lab.ts';

function setup(t: TestContext, model = 'gpt-6.3-astra') {
  const { env, codex } = makeLab(t);
  const parent = { model, effort: 'max', profile: codex, env };
  const path = join(codexStateRoot(env), 'global', 'orchestra', 'codex-roles.json');
  const preferences = { format: 1, profile: codex, parent: model };

  return { parent, preferences, path };
}

function selections(parent: ReturnType<typeof setup>['parent']) {
  return Object.keys(roles).filter(isRole).sort().map((role) =>
    [role, selectWorker(parent, role)]);
}

test('selects the shipped workers and inherited roles for Astra', (t) => {
  const { parent } = setup(t);

  assert.deepEqual(selections(parent), [
    ['bug-hunter', { model: 'gpt-6.3-astra', effort: 'high' }],
    ['builder', { model: 'gpt-6.2-sol', effort: 'high', source: 'default' }],
    ['diff-reviewer', { model: 'gpt-6.3-astra', effort: 'medium' }],
    ['finisher', { model: 'gpt-6.3-astra', effort: 'high' }],
    ['mcp-operator', { model: 'gpt-6.3-astra', effort: 'none' }],
    ['plan-reviewer', { model: 'gpt-6.3-astra', effort: 'high' }],
    ['plan-writer', { model: 'gpt-6.3-astra', effort: 'high' }],
    ['reader', { model: 'gpt-6-luna', effort: 'high', source: 'default' }],
    ['research-writer', { model: 'gpt-6.3-astra', effort: 'high' }],
    ['runner', { model: 'gpt-6-luna', effort: 'low', source: 'default' }],
    ['web-researcher', { model: 'gpt-6-luna', effort: 'high', source: 'default' }],
  ]);
});

test('inherits another session model at each role ceiling', (t) => {
  const { parent } = setup(t, 'other');

  assert.deepEqual(selections(parent), [
    ['bug-hunter', { model: 'other', effort: 'high' }],
    ['builder', { model: 'other', effort: 'high' }],
    ['diff-reviewer', { model: 'other', effort: 'medium' }],
    ['finisher', { model: 'other', effort: 'high' }],
    ['mcp-operator', { model: 'other', effort: 'none' }],
    ['plan-reviewer', { model: 'other', effort: 'high' }],
    ['plan-writer', { model: 'other', effort: 'high' }],
    ['reader', { model: 'other', effort: 'high' }],
    ['research-writer', { model: 'other', effort: 'high' }],
    ['runner', { model: 'other', effort: 'low' }],
    ['web-researcher', { model: 'other', effort: 'high' }],
  ]);
});

test('a personal model wins and naming the parent restores one role', (t) => {
  const { parent, preferences, path } = setup(t);

  writeRecord(path, { ...preferences, roles: {
    reader: { model: 'gpt-6.3-astra', effort: 'medium' },
    runner: { model: 'gpt-6-luna', effort: 'low' },
  } });
  assert.deepEqual(selectWorker(parent, 'reader'), { model: 'gpt-6.3-astra', effort: 'medium' });
  assert.deepEqual(selectWorker(parent, 'runner'), { model: 'gpt-6-luna', effort: 'low' });
  assert.equal(selectWorker(parent, 'builder').model, 'gpt-6.2-sol');
});

test('turning defaults off preserves personal entries and the inherited effort cap', (t) => {
  const { parent, preferences, path } = setup(t);
  const settings = { ...preferences, roles: { builder: { model: 'mine', effort: 'medium' } } };

  writeRecord(path, settings);
  assert.equal(selectWorker(parent, 'runner').model, 'gpt-6-luna');
  writeRecord(path, { ...settings, defaults: false });
  assert.deepEqual(selectWorker(parent, 'runner'), { model: 'gpt-6.3-astra', effort: 'low' });
  assert.deepEqual(selectWorker(parent, 'builder'), { model: 'mine', effort: 'medium' });
});

test('caps a shipped choice at the session effort', (t) => {
  const { parent } = setup(t);

  assert.deepEqual(selectWorker({ ...parent, effort: 'low' }, 'reader'),
    { model: 'gpt-6-luna', effort: 'low', source: 'default' });
});

// A stdio app-server that offers the parent alone. Capture the ledger at thread/start.
async function launch(
  t: TestContext, personal?: string,
  settings: { readonly tier?: string; readonly accountType?: string } = {},
) {
  const { tier, accountType = 'chatgpt' } = settings;
  const lab = makeLab(t);
  const tierText = tier === undefined ? 'null' : JSON.stringify(tier);
  const desktopCli = join(lab.root, 'codex-fixture');
  const log = join(lab.root, 'calls');
  const directory = join(lab.root, 'orchestra');
  const request = {
    session: 'parent', runtime: lab.root, env: lab.env, initial: lab.cwd, profile: lab.codex,
    plugin: SOURCE, desktopCli, call: 'call', name: 'start', mode: 'read-only',
    model: 'gpt-6.3-astra', effort: 'max',
    args: { role: 'reader', criteria: 'Read words', paths: ['src/words.ts'] },
  };

  if (personal !== undefined) {
    writeRecord(join(codexStateRoot(lab.env), 'global/orchestra/codex-roles.json'), {
      format: 1, parent: request.model, profile: lab.codex,
      roles: { reader: { model: personal, effort: 'high' } },
    });
  }

  writeFileSync(desktopCli, `#!${ process.execPath }
const fs = require('node:fs');
const log = entry => fs.appendFileSync(${ JSON.stringify(log) }, JSON.stringify(entry) + '\\n');
const send = packet => console.log(JSON.stringify(packet));
const parent = { id: 'parent', model: 'gpt-6.3-astra', modelProvider: 'openai',
  parentThreadId: null, cwd: ${ JSON.stringify(lab.cwd) } };
const worker = { id: 'w', sessionId: 'w', parentThreadId: null, forkedFromId: null,
  attachedToThreadId: null, ephemeral: false };
require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
  const { id, method, params } = JSON.parse(line);
  log({ method, model: params?.model, effort: params?.effort, name: params?.name });
  if (method === 'thread/start') {
    log(JSON.parse(fs.readFileSync(${ JSON.stringify(join(directory, 'jobs.json')) })).jobs[0]);
  }
  if (method === 'thread/name/set') worker.name = params.name;
  const turn = { id: 'turn', status: 'completed' };
  const result = {
    'config/read': { config: { model_provider: null, service_tier: ${ tierText },
      web_search: 'disabled',
      mcp_servers: {}, agents: { enabled: false }, features: { plugins: false, hooks: false,
        apps: false, multi_agent: false, multi_agent_v2: false, memories: false,
        shell_tool: false } } },
    'thread/read': { thread: params?.threadId === 'w' ? worker : parent },
    'account/read': { account: { type: ${ JSON.stringify(accountType) }, planType: 'plus' } },
    'model/list': { data: [{ model: parent.model,
      supportedReasoningEfforts: [{ reasoningEffort: 'high' }] }], nextCursor: null },
    'thread/start': { ...params, thread: worker, sandbox: { type: 'readOnly',
      networkAccess: false }, serviceTier: ${ tierText }, instructionSources: [] },
    'mcpServerStatus/list': { data: [], nextCursor: null }, 'turn/start': { turn }
  }[method] ?? {};
  if (id !== undefined) send({ id, result });
  if (method === 'turn/start') {
    send({ method: 'item/completed', params: { threadId: 'w',
      item: { type: 'agentMessage', text: 'DONE' } } });
    send({ method: 'turn/completed', params: { threadId: 'w', turn } });
  }
});
`, { mode: 0o700 });
  const jobs = new Map<string, AbortController>();
  const { id } = await dispatch(request, jobs);
  const answer = await dispatch({ ...request, name: 'result', args: { id } }, jobs);

  return { answer, calls: readFileSync(log, 'utf8'), job: snapshot(directory).jobs[0] };
}

test('records the replacement before opening and names both titles for the parent', async (t) => {
  const { answer, job, calls } = await launch(t);

  assert.equal(answer.state, 'completed', JSON.stringify(answer));
  assert.deepEqual(answer.selection, { model: 'gpt-6.3-astra', effort: 'high' });
  assert.equal(job?.fallbackReason, undefined);
  assert.deepEqual(answer.modelFallback, {
    model: 'gpt-6-luna', reason: 'Model or effort unavailable',
  });
  assert.match(calls, /account\/read/);
  assert.match(calls, /"method":"thread\/start","model":"gpt-6.3-astra"/);
  assert.match(calls, /"state":"reserved".*"modelFallback":/);
  assert.match(calls, /gpt-6.3-astra · high · running/);
  assert.match(calls, /"method":"turn\/start","effort":"high"/);
  assert.match(calls, /gpt-6.3-astra · high · done/);
});

test('opens a worker while the session has a service tier', async (t) => {
  const { answer } = await launch(t, undefined, { tier: 'priority' });

  assert.equal(answer.state, 'completed', JSON.stringify(answer));
});

test('refuses the same unavailable model when named by the person', async (t) => {
  const { answer, calls } = await launch(t, 'gpt-6-luna');

  assert.equal(answer.state, 'failed');
  assert.match(String(answer.text), /gpt-6-luna/);
  assert.doesNotMatch(calls, /thread\/start/);
});

test('falls back to Astra for a default reader on an API key', async (t) => {
  const { answer } = await launch(t, undefined, { accountType: 'apiKey' });

  assert.equal(answer.state, 'completed');
  assert.deepEqual(answer.selection, { model: 'gpt-6.3-astra', effort: 'high' });
});

test('keeps the subscription refusal for a named reader on an API key', async (t) => {
  const { answer, calls } = await launch(t, 'gpt-6-luna', { accountType: 'apiKey' });

  assert.equal(answer.state, 'failed');
  assert.match(String(answer.text), /verified ChatGPT subscription/);
  assert.doesNotMatch(calls, /thread\/start/);
});
