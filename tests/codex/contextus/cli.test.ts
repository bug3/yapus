import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { dive, INSTRUCTIONS } from '../../../hooks/codex/contextus/research/dive.ts';
import {
  diveReport, diveStore, readFindings,
} from '../../../hooks/codex/contextus/research/dive-store.ts';
import { researchFile } from '../../../hooks/codex/contextus/research/research-file.ts';
import { researchProof } from '../../../hooks/codex/contextus/research/research-proof.ts';
import { scope } from '../../../hooks/codex/contextus/research/scope.ts';
import { setOption } from '../../../hooks/codex/orchestra/commands/set-option.ts';
import { dispatch } from '../../../hooks/codex/orchestra/jobs/dispatch.ts';
import type { Invocation } from '../../../hooks/codex/orchestra/register.ts';
import type { openWorker } from '../../../hooks/codex/orchestra/worker/open-worker.ts';
import {
  runTurn, type Task, type WebAction,
} from '../../../hooks/codex/orchestra/worker/run-turn.ts';
import { plugin } from '../../../hooks/codex/package/resolve-plugins.ts';
import { hashText } from '../../../hooks/shared/files/hash-text.ts';
import { type Fields, readRecord } from '../../../hooks/shared/files/read-record.ts';
import { writeRecord } from '../../../hooks/shared/files/write-record.ts';
import {
  codexKeys,
  codexStateRoot,
  runtimeRoot,
} from '../../../hooks/shared/store/layout/machine-store.ts';
import { installYapus } from '../fixtures/install-yapus.ts';
import { type Lab, live, makeLab } from '../fixtures/make-lab.ts';
import { runScenario } from '../fixtures/run-scenario.ts';
import type { Probe, Step } from '../fixtures/start-provider.ts';
import { toolReplies } from '../fixtures/tool-replies.ts';

const NAMESPACE = 'mcp__yapus_orchestra';
const PLAN = '2026-12/checks';
const QUESTIONS = ['export', 'result', 'parameter'].map((subject) => ({
  question: `What is the ${ subject }?`, paths: ['src/words.ts'],
}));

function script(probe: Probe, root: string): Step {
  const last = probe.messages.at(-1) ?? '';

  if (probe.messages.length === 1) {
    return { name: 'dive', namespace: NAMESPACE, args: { plan: PLAN, questions: QUESTIONS } };
  }

  if (last.includes('fixture-task')) {
    const reply = toolReplies(last).at(-1);

    if (reply?.state === 'completed' && !last.includes('"name":"exec_command"')) {
      const tool = join(root, 'hooks/codex/contextus/commands/main.ts');

      return { name: 'exec_command', args: {
        cmd: `node "${ tool }" deep-dive ${ String(reply.id) }`,
      } };
    }

    if (reply?.state !== 'running') {
      return 'finish';
    }

    return { name: 'result', namespace: NAMESPACE, args: { id: reply.id } };
  }

  if (last.includes('Verify only this claim')) {
    const evidence = 'Shown: src/words.ts:2 return words;\nVerdict: supported';

    return { text: JSON.stringify({ evidence }) };
  }

  if (last.includes('unresolved questions')) {
    return { text: JSON.stringify({ followUps: [] }) };
  }

  const subject = QUESTIONS.find((item) => last.includes(item.question));

  return { text: JSON.stringify({ claims: [{
    path: 'src/words.ts', line: 2, endLine: 2, excerpt: 'return words;',
    claim: `Returns words for ${ subject?.question ?? 'input' }`,
  }] }) };
}

test('installed Contextus runs separate gather and verification threads through Orchestra',
  live, async (t) => {
    const lab = makeLab(t);

    mkdirSync(join(lab.cwd, '.yapus/plans', PLAN), { recursive: true });
    const root = join(lab.codex, 'plugins/cache/yapus/contextus', plugin('contextus').version);
    const probe = await runScenario(lab, (current) => script(current, root), {
      install: () => installYapus(lab, 'contextus'),
    });
    const response = toolReplies(probe.messages.at(-1) ?? '[]').at(-1);

    assert.equal(response?.state, 'completed', probe.log.slice(-1200));
    assert.equal(response.web, 'not used');
    assert.equal(response.launches, 7);
    const runtime = runtimeRoot(lab.env.HOME ?? '', codexKeys(lab.env));
    const [session] = readdirSync(runtime);
    const directory = diveStore(join(runtime, session ?? ''), String(response.id));
    const report = diveReport(directory);
    const stages = join(directory, 'stages');
    const threads = readdirSync(stages).map((file) =>
      /"thread":"([^"]+)"/.exec(readFileSync(join(stages, file), 'utf8'))?.[1]);

    assert.equal(new Set(threads).size, 7);
    assert.deepEqual(report.counts, { supported: 3, unsupported: 0, unverified: 0 });
    const planDirectory = join(lab.cwd, '.yapus/plans', PLAN);

    assert.deepEqual(readdirSync(planDirectory), ['research'], probe.log.slice(-1000));
    const files = readdirSync(join(planDirectory, 'research'));

    assert.equal(files.length, 1, probe.log.slice(-1000));
    assert.match(files[0] ?? '', /^[a-f0-9]{8}\.md$/);
    assert.ok(execFileSync(process.execPath, [
      join(root, 'hooks/codex/contextus/commands/main.ts'), 'dive-report', String(response.id),
    ], { cwd: lab.cwd, env: { ...lab.env, CODEX_THREAD_ID: session },
      timeout: 5000, encoding: 'utf8' }).includes('not used'));
  });

// The same worker answers, each JSON reply inside a Markdown fence.
function fenced(probe: Probe, root: string): Step {
  const step = script(probe, root);

  return typeof step === 'object' && 'text' in step
    ? { text: `\`\`\`json\n${ step.text }\n\`\`\`` } : step;
}

test('installed Contextus reads fenced worker replies and finishes the dive', live, async (t) => {
  const lab = makeLab(t);

  mkdirSync(join(lab.cwd, '.yapus/plans', PLAN), { recursive: true });
  const root = join(lab.codex, 'plugins/cache/yapus/contextus', plugin('contextus').version);
  const probe = await runScenario(lab, (current) => fenced(current, root), {
    install: () => installYapus(lab, 'contextus'),
  });
  const response = toolReplies(probe.messages.at(-1) ?? '[]').at(-1);

  assert.equal(response?.state, 'completed', probe.log.slice(-1200));
  assert.deepEqual(response.counts, { supported: 3, unsupported: 0, unverified: 0 });
  assert.equal(response.malformedReplies, 0);
});

for (const previous of ['completed', 'old id', 'legacy settings', 'different role settings']) {
  test(`no relaunch for earlier research under ${ previous }`, live, async (t) => {
    const lab = makeLab(t);
    const args = { plan: PLAN, questions: QUESTIONS };
    const { id } = scope(lab.cwd, args);
    const sessions = runtimeRoot(lab.env.HOME ?? '', codexKeys(lab.env));
    let file = '';
    let saved = '';
    let prior = '';

    mkdirSync(join(lab.cwd, '.yapus/plans', PLAN), { recursive: true });
    const probe = await runScenario(lab, ({ messages }) => {
      if (messages.length > 1) {
        return 'finish';
      }

      const session = readdirSync(sessions)[0] ?? '';
      const where = { initial: lab.cwd, env: lab.env, session };
      const proof = researchProof(where, PLAN, QUESTIONS.map((question) => question.paths));
      const settings = [id, proof, 'isolated', 'medium'];
      const roles = [{ model: 'other', effort: 'low' }, { model: 'isolated', effort: 'medium' }];
      const old = hashText(JSON.stringify(previous.endsWith('settings')
        ? [...settings, ...roles] : settings));

      prior = `dive-${ old }`;
      const directory = diveStore(join(sessions, session), prior);

      mkdirSync(join(directory, 'stages'), { recursive: true });
      file = join(directory, 'state.json');
      saved = JSON.stringify({
        state: previous === 'completed' ? previous : 'failed', proof,
        scope: previous === 'different role settings' ? id : undefined,
        findings: [], counts: { supported: 0 },
      });
      writeFileSync(file, saved);

      if (previous !== 'completed') {
        writeFileSync(join(directory, 'stages/prior.json'), '{"status":"pending"}');
      }

      return { name: 'dive', namespace: NAMESPACE, args };
    }, { install: () => installYapus(lab, 'contextus') });
    const response = toolReplies(probe.messages.at(-1) ?? '[]').at(-1);

    assert.equal(response?.state, previous === 'completed' ? previous : 'unknown');
    assert.equal(response.id, prior);
    assert.equal(readFileSync(file, 'utf8'), saved);
    assert.equal(probe.messages.length, 2);
  });
}

test('a draft agreement blocks a dive before launching a worker', live, async (t) => {
  const lab = makeLab(t);
  const folder = join(lab.cwd, '.yapus/plans', PLAN);

  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'agreement.md'), '## Work\nPending\n');
  const probe = await runScenario(lab, (current) =>
    current.messages.length === 1 ? script(current, lab.root) : 'finish', {
    install: () => installYapus(lab, 'contextus'),
  });

  assert.match(probe.log, /verified agreement/);
  assert.ok(probe.messages.every((text) => text.includes('fixture-task')));
  assert.deepEqual(readdirSync(folder), ['agreement.md']);
});

test('one clarification per conflicting vote stays in the original verifier', live, async (t) => {
  const lab = makeLab(t);
  const folder = join(lab.cwd, '.yapus/plans', PLAN);
  const root = join(lab.codex, 'plugins/cache/yapus/contextus', plugin('contextus').version);
  const mixed = 'Shown: name\nNot shown: claim\nVerdict: supported';
  const reply = (evidence: string) => ({ text: JSON.stringify({ evidence }) });
  const ids: string[] = [];

  mkdirSync(folder, { recursive: true });
  const probe = await runScenario(lab, (current, thread) => {
    const last = current.messages.at(-1) ?? '';

    if (!last.includes('Verify only this claim')) {
      return script(current, root);
    }

    ids.push(thread);

    if (!last.includes('The evidence reports a missing fact')) {
      return reply(mixed);
    }

    if (last.includes('What is the export?')) {
      return reply('Shown: src/words.ts:2 return words;\nVerdict: supported');
    }

    return last.includes('What is the result?')
      ? reply('Not shown: source contradicts claim\nVerdict: unsupported') : reply(mixed);
  }, { install: () => installYapus(lab, 'contextus') });
  const response = toolReplies(probe.messages.at(-1) ?? '[]').at(-1);

  assert.equal(response?.state, 'completed', probe.log.slice(-900));
  assert.equal(response.launches, 7);
  assert.equal(response.clarifications, 3);
  assert.deepEqual(response.counts, { supported: 1, unsupported: 1, unverified: 1 });
  const [a, b, c] = new Set(ids);

  assert.ok(!ids.includes(''));
  assert.deepEqual(ids, [a, a, b, b, c, c]);
});

const DIVE = `dive-${ 'a'.repeat(64) }`;

// A call as Orchestra's MCP server hands it on, in a session whose three hooks took this turn.
function call(lab: Lab, name: string, args: Fields): Invocation {
  for (const owner of ['orchestra', 'memento', 'contextus']) {
    writeRecord(join(lab.root, owner, 'active.json'), {
      format: 1, epoch: 'started', turn: 'current', initial: lab.cwd,
    });
  }

  return {
    call: 'fixture-call', name, args, session: 'current', initial: lab.cwd, runtime: lab.root,
    profile: lab.codex, plugin: lab.root, model: 'isolated', effort: 'medium',
    mode: '', env: lab.env,
  };
}

function switchOff(lab: Lab): void {
  const target = { dataDir: codexStateRoot(lab.env), sessionId: 'current' };

  setOption(target, 'switch', ['off']);
}

test('reads the state of a dive and cancels its worker while Orchestra is off', async (t) => {
  const lab = makeLab(t);
  const worker = new AbortController();

  switchOff(lab);
  writeRecord(join(diveStore(lab.root, DIVE), 'state.json'), { state: 'running' });
  const status = await dispatch(call(lab, 'status', { id: DIVE }), new Map([[DIVE, worker]]));
  const cancel = await dispatch(call(lab, 'cancel', { id: DIVE }), new Map([[DIVE, worker]]));

  assert.equal(status.state, 'running');
  assert.equal(cancel.state, 'running');
  assert.equal(worker.signal.aborted, true);
});

test('reads the result of a finished dive while Orchestra is off', async (t) => {
  const lab = makeLab(t);

  switchOff(lab);
  writeRecord(join(diveStore(lab.root, DIVE), 'state.json'), {
    state: 'completed', counts: { supported: 3, unsupported: 0, unverified: 0 },
  });
  const reply = await dispatch(call(lab, 'result', { id: DIVE }), new Map());

  assert.equal(reply.state, 'completed');
  assert.deepEqual(reply.counts, { supported: 3, unsupported: 0, unverified: 0 });
});

test('refuses a new dive while Orchestra is off', async (t) => {
  const lab = makeLab(t);

  switchOff(lab);
  await assert.rejects(dispatch(call(lab, 'dive', { plan: PLAN, questions: QUESTIONS }),
    new Map()), /Enable Orchestra before a dive/);
});

test('names each unresolved stage and its thread when a dive refuses a new start',
  async (t) => {
    const lab = makeLab(t);
    const args = { plan: PLAN, questions: QUESTIONS };
    const where = { initial: lab.cwd, env: lab.env, session: 'current' };

    mkdirSync(join(lab.cwd, '.yapus/plans', PLAN), { recursive: true });
    const proof = researchProof(where, PLAN, QUESTIONS.map((question) => question.paths));
    const stages = join(diveStore(lab.root, DIVE), 'stages');

    writeRecord(join(diveStore(lab.root, DIVE), 'state.json'), {
      state: 'failed', proof, scope: scope(lab.cwd, args).id,
    });
    writeRecord(join(stages, 'first.json'), {
      label: 'gather-repo:Q1', start: 1, status: 'done', thread: 'thread-1', reply: {},
    });
    writeRecord(join(stages, 'second.json'), {
      label: 'verify-repo:Q1.C1', start: 2, status: 'unresolved', startRequested: true,
      thread: 'thread-2',
    });
    writeRecord(join(stages, 'third.json'), {
      label: 'verify-repo:Q1.C2', start: 3, status: 'starting', startRequested: true,
    });

    assert.deepEqual(await dispatch(call(lab, 'dive', args), new Map()), {
      id: DIVE, state: 'unknown',
      detail: 'Unresolved dive. verify-repo:Q1.C1 ran in thread thread-2 with no answer; '
        + 'verify-repo:Q1.C2 sent its start with no thread. A worker may have run, so Yapus '
        + 'starts no stage again. Check the workers with contextus:dive-report',
    });
  });

test('names the recorded state when a dive with no unresolved stage refuses a new start',
  async (t) => {
    const lab = makeLab(t);
    const args = { plan: PLAN, questions: QUESTIONS };
    const where = { initial: lab.cwd, env: lab.env, session: 'current' };

    mkdirSync(join(lab.cwd, '.yapus/plans', PLAN), { recursive: true });
    const proof = researchProof(where, PLAN, QUESTIONS.map((question) => question.paths));

    writeRecord(join(diveStore(lab.root, DIVE), 'state.json'), {
      state: 'running', proof, scope: scope(lab.cwd, args).id,
    });

    assert.deepEqual(await dispatch(call(lab, 'dive', args), new Map()), {
      id: DIVE, state: 'unknown',
      detail: 'Unresolved dive. Its research has no recorded end (state running). A worker may '
        + 'have run, so Yapus starts no stage again. Check the workers with contextus:dive-report',
    });
  });

function splitDive(lab: Lab) {
  const args = { plan: PLAN, questions: QUESTIONS };
  const request = call(lab, 'dive', args);

  mkdirSync(join(lab.cwd, '.yapus/plans', PLAN), { recursive: true });
  writeRecord(join(codexStateRoot(lab.env), 'global', 'orchestra', 'codex-roles.json'), {
    format: 1, profile: lab.codex, parent: 'isolated',
    roles: { reader: { model: 'other', effort: 'low' } },
  });
  const proof = researchProof(request, PLAN, QUESTIONS.map((question) => question.paths));
  const digest = scope(lab.cwd, args).id;
  const reader = { model: 'other', effort: 'low' };
  const writer = { model: 'isolated', effort: 'medium' };
  const settings = [digest, proof, 'isolated', 'medium'];
  const prior = `dive-${ hashText(JSON.stringify([...settings, reader, writer])) }`;
  const id = `dive-${ hashText(JSON.stringify([...settings, {
    gather: reader, verify: writer, completeness: writer,
  }])) }`;

  return { request, proof, digest, prior, id };
}

function stageReply(instructions: string): string {
  if (instructions.startsWith(INSTRUCTIONS.verify)) {
    return '{"evidence":"Shown: return words;\\nVerdict: supported"}';
  }

  if (instructions.startsWith(INSTRUCTIONS.completeness)) {
    return '{"followUps":[]}';
  }

  return JSON.stringify({ claims: [{
    path: 'src/words.ts', line: 2, endLine: 2, excerpt: 'return words;', claim: 'Returns words',
  }] });
}

test('gathers with the reader and checks claims and coverage with the writer', async (t) => {
  const { request } = splitDive(makeLab(t));
  const jobs = new Map<string, AbortController>();
  const calls: string[] = [];

  function answer(parent: Invocation, task: Task) {
    const { model, effort } = task.selection;

    assert.equal(parent.model, 'isolated');
    calls.push(`${ model } ${ effort } ${ String(task.timeout) }`);
    task.started(String(calls.length));

    return Promise.resolve(stageReply(task.instructions));
  }

  const { id } = await dive(request, jobs, { run: answer });
  const report = await dive({ ...request, name: 'result', args: { id } }, jobs);

  assert.equal(report.state, 'completed', String(report.detail));
  assert.deepEqual(calls, [
    'other low 120000', 'isolated medium 180000', 'other low 120000', 'other low 120000',
    'isolated medium 180000',
  ]);
});

function mixedDive(lab: Lab): Invocation {
  const questions = [...QUESTIONS, { lane: 'web', question: 'Public release?' }];

  mkdirSync(join(lab.cwd, '.yapus/plans', PLAN), { recursive: true });

  return call(lab, 'dive', { plan: PLAN, questions });
}

test('a web-only dive skips the reader probe and reuses its id across reader changes',
  async (t) => {
    const lab = makeLab(t);
    const questions = QUESTIONS.map(({ question }) => ({ lane: 'web', question }));
    const parent = 'gpt-6.3-astra';
    const request = { ...mixedDive(lab), model: parent, args: { plan: PLAN, questions } };
    const jobs = new Map<string, AbortController>();
    const settings = join(codexStateRoot(lab.env), 'global/orchestra/codex-roles.json');
    const online = Object.fromEntries([['web-researcher', { model: parent, effort: 'medium' }]]);
    const choices = { format: 1, profile: lab.codex, parent };
    const workers = {
      open: () => Promise.reject(new Error('Unexpected catalog probe')),
      run: () => Promise.resolve('{"claims":[],"followUps":[]}'),
    };

    writeRecord(settings, { ...choices, roles: online });
    const { id } = await dive(request, jobs, workers);
    const report = await dive({ ...request, name: 'result', args: { id } }, jobs);

    assert.equal(report.state, 'completed', String(report.detail));
    assert.equal(report.model, parent);
    writeRecord(settings, { ...choices, roles: {
      ...online, reader: { model: 'other', effort: 'low' },
    } });
    assert.deepEqual(await dive(request, jobs, workers), { id, state: 'completed' });
  });

test('shutdown during the model probe stops the dive before admission', async (t) => {
  const request = { ...mixedDive(makeLab(t)), model: 'gpt-6.3-astra' };
  const jobs = new Map<string, AbortController>();
  const open: typeof openWorker = (parent, task) => {
    jobs.forEach((controller) => {
      controller.abort();
    });
    assert.ok(task.signal.aborted);
    task.starting?.();

    return Promise.reject(new Error(parent.model));
  };
  const run = t.mock.fn(() => Promise.reject(new Error('Unexpected launch')));

  await assert.rejects(dive(request, jobs, { open, run }), { name: 'AbortError' });
  assert.equal(run.mock.callCount(), 0);
  assert.equal(jobs.size, 0);
});

test('rechecks the shipped model before reusing a dive that fell back', async (t) => {
  const lab = makeLab(t);
  const request = { ...mixedDive(lab), model: 'gpt-6.3-astra' };
  const jobs = new Map<string, AbortController>();
  const models: string[] = [];
  const fallback = { model: 'gpt-6.3-astra', effort: 'medium' };
  const available: typeof openWorker = (parent, task) => {
    task.starting?.();

    return Promise.reject(new Error(`Unexpected thread start on ${ parent.model }`));
  };
  const unavailable: typeof openWorker = (parent, task, notify) => {
    task.onFallback?.(fallback);

    return available(parent, task, notify);
  };
  const reply = JSON.stringify({
    claims: [{ claim: 'Released', url: 'https://example.org/release' }],
    evidence: 'Not shown: release\nVerdict: unopened', followUps: [],
  });

  function answer(parent: Invocation, task: Task) {
    task.started(String(models.push(task.selection.model)));
    assert.equal(parent.model, 'gpt-6.3-astra');
    assert.equal(task.selection.source, undefined);

    return Promise.resolve(reply);
  }

  async function finish(open: typeof openWorker) {
    const { id } = await dive(request, jobs, { run: answer, open });
    const report = await dive({ ...request, name: 'result', args: { id } }, jobs);

    assert.equal(report.state, 'completed', String(report.detail));

    return report;
  }

  const first = await finish(unavailable);

  assert.equal(first.model, fallback.model);
  assert.deepEqual(first.webSelection, fallback);
  const folder = join(diveStore(lab.root, String(first.id)), 'stages');
  const selections = readdirSync(folder).map((file) =>
    readRecord(join(folder, file)).selection);

  assert.deepEqual(selections, models.map(() => fallback));
  const launches = models.length;

  assert.equal((await finish(unavailable)).id, first.id);
  assert.equal(models.length, launches);
  const next = await finish(available);

  assert.notEqual(next.id, first.id);
  assert.equal(next.model, 'gpt-6-luna');
  assert.deepEqual(next.webSelection, { model: 'gpt-6-luna', effort: 'medium' });
  assert.ok(models.slice(launches).includes('gpt-6-luna'));
  assert.equal((await finish(unavailable)).id, first.id);
  await assert.rejects(finish(() => Promise.reject(new Error('Unreadable catalog'))),
    /Unreadable catalog/);
});

test('a mixed dive that fails before its first start reports web requested', async (t) => {
  const request = mixedDive(makeLab(t));
  const jobs = new Map<string, AbortController>();
  const run = () => Promise.reject(new Error('Missing CLI'));
  const { id } = await dive(request, jobs, { run });
  const report = await dive({ ...request, name: 'result', args: { id } }, jobs);

  assert.equal(report.state, 'failed');
  assert.equal(report.web, 'requested');
  assert.equal(report.tools, 'source snapshots only');
});

test('a completed web question without observed actions reports requested in both outputs',
  async (t) => {
    const lab = makeLab(t);
    const request = mixedDive(lab);
    const jobs = new Map<string, AbortController>();
    const actions = [{ kind: 'search', query: 'q' }];
    const run = (parent: Invocation, task: Task) => {
      task.started(parent.call);

      return Promise.resolve(JSON.stringify({ claims: [], followUps: [], actions }));
    };
    const { id } = await dive(request, jobs, { run });
    const report = await dive({ ...request, name: 'result', args: { id } }, jobs);
    const saved = readFindings(diveStore(lab.root, String(id)));
    const file = researchFile(lab.cwd, PLAN, saved);

    assert.match(readFileSync(file, 'utf8'), /Web research was requested\./);
    assert.equal(report.web, 'requested');
    assert.equal(report.tools, 'source snapshots only');
  });

test('reuses the completed stage split instead of a dive verified by the reader', async (t) => {
  const lab = makeLab(t);
  const { request, prior, id } = splitDive(lab);

  writeRecord(join(diveStore(lab.root, prior), 'state.json'), { state: 'completed' });
  writeRecord(join(diveStore(lab.root, id), 'state.json'), { state: 'completed' });
  assert.deepEqual(await dispatch(request, new Map()), { id, state: 'completed' });
});

test('requires reconciliation of an active dive under the earlier split', async (t) => {
  const lab = makeLab(t);
  const { request, proof, digest, prior } = splitDive(lab);

  writeRecord(join(diveStore(lab.root, prior), 'state.json'), {
    state: 'running', proof, scope: digest,
  });
  const reply = await dispatch(request, new Map([[prior, new AbortController()]]));

  assert.equal(reply.id, prior);
  assert.equal(reply.state, 'unknown');
});

test('keeps no job of a dive whose first state write fails', async (t) => {
  const lab = makeLab(t);
  const args = { plan: PLAN, questions: QUESTIONS };
  const where = { initial: lab.cwd, env: lab.env, session: 'current' };
  const jobs = new Map<string, AbortController>();
  const worker = { model: 'isolated', effort: 'medium' };

  mkdirSync(join(lab.cwd, '.yapus/plans', PLAN), { recursive: true });
  mkdirSync(join(lab.root, 'contextus'));
  const proof = researchProof(where, PLAN, QUESTIONS.map((question) => question.paths));
  const id = `dive-${ hashText(JSON.stringify([
    scope(lab.cwd, args).id, proof, 'isolated', 'medium',
    { gather: worker, verify: worker, completeness: worker },
  ])) }`;

  // A file where the dive's directory belongs makes its first state write fail.
  writeFileSync(diveStore(lab.root, id), '');
  await assert.rejects(dispatch(call(lab, 'dive', args), jobs), /EEXIST|ENOTDIR/);
  assert.equal(jobs.size, 0);
});

test('only the accepted turn delivers completed web actions including each open result',
  async (t) => {
    const request = call(makeLab(t), 'dive', {});
    const actions: WebAction[] = [];
    const url = 'https://example.org/first';
    const other = 'https://example.org/second';
    const page = { type: 'webSearch', action: { type: 'openPage', url },
      results: [{ url }, { url: other }] };
    const params = { threadId: 'worker', turnId: 'final', item: page };
    let id = 'first';

    const answer = await runTurn(request, {
      input: 'check', selection: request, instructions: 'verify', timeout: 5000,
      signal: new AbortController().signal, started: () => undefined, clarify: () => 'repeat',
      onWebAction: (action) => actions.push(action),
    }, (...[, , notify]) => Promise.resolve({
      threadId: 'worker',
      close: () => Promise.resolve(),
      server: {
        stopped: new Promise<void>(() => undefined), close: () => undefined,
        call() {
          const turn = { id, status: 'completed' };

          notify('item/completed', { ...params, threadId: 'other' });
          notify('item/completed', { ...params, turnId: 'other' });
          notify('item/started', params);
          notify('item/completed', { ...params, turnId: id });
          notify('item/completed', { ...params, turnId: id, item: {
            type: 'webSearch', action: { type: 'search', query: id }, results: [{ url }],
          } });
          notify('item/completed', { ...params, turnId: id,
            item: { type: 'agentMessage', text: 'answer' } });
          notify('item/completed', { ...params, turnId: 'other',
            item: { type: 'agentMessage', text: 'stale' } });
          notify('turn/completed', { ...params, turn });
          id = 'final';

          return Promise.resolve({ turn });
        },
      },
    }));

    assert.equal(answer, 'answer');
    assert.deepEqual(actions, [
      { kind: 'open', url }, { kind: 'open', url: other }, { kind: 'search', query: 'final' },
    ]);
  });

test('only mixed dives change id with the web model and give live search to web stages',
  async (t) => {
    const lab = makeLab(t);
    const { request } = splitDive(lab);
    const jobs = new Map<string, AbortController>();
    const questions = [...QUESTIONS, { lane: 'web', question: 'Public release?' }];
    const mixed = { ...request, args: { plan: PLAN, questions } };
    const calls: string[] = [];
    const url = 'https://example.org/release';

    function answer(parent: Invocation, task: Task) {
      assert.equal(parent.initial, lab.cwd);
      task.started(String(calls.push(task.selection.model)));

      if (task.webSearch !== 'live') {
        assert.equal(task.webSearch ?? 'disabled', 'disabled');

        return Promise.resolve(stageReply(task.instructions));
      }

      assert.equal(task.access?.kind ?? 'read-only', 'read-only');
      assert.equal(task.timeout, 300000);
      assert.doesNotMatch(task.instructions, /Do not use tools/);
      assert.doesNotMatch(task.input, /words.ts|firstLetters|return words|What is the/);
      task.onWebAction?.({ kind: 'open', url });

      return Promise.resolve(JSON.stringify(task.input.includes('Public release?')
        ? { claims: [{ claim: 'Released', url }] }
        : { evidence: `Shown: ${ url } released\nVerdict: supported` }));
    }

    async function finish(input: Invocation) {
      const { id } = await dive(input, jobs, { run: answer });
      const report = await dive({ ...input, name: 'result', args: { id } }, jobs);

      assert.equal(report.state, 'completed', String(report.detail));

      return report;
    }

    const repo = await finish(request);
    const first = await finish(mixed);

    assert.equal(first.web, 'used');
    assert.deepEqual(first.counts, { supported: 1, unsupported: 0, unverified: 3 });
    writeRecord(join(codexStateRoot(lab.env), 'global', 'orchestra', 'codex-roles.json'), {
      format: 1, profile: lab.codex, parent: 'isolated',
      roles: Object.fromEntries([
        ['reader', { model: 'other', effort: 'low' }],
        ['web-researcher', { model: 'web', effort: 'low' }],
      ]),
    });
    assert.equal((await finish(request)).id, repo.id);
    assert.notEqual((await finish(mixed)).id, first.id);
    assert.equal(calls.filter((model) => model === 'web').length, 2);
  });

test('web-only reports omit source snapshots', (t) => {
  const { root } = makeLab(t);

  writeRecord(join(root, 'state.json'), { groups: ['web', 'web', 'web'] });
  assert.equal(diveReport(root).tools, 'none');
  writeRecord(join(root, 'stages/search.json'), {
    actions: [{ kind: 'search', query: 'release' }],
  });
  assert.equal(diveReport(root).tools, 'web search only');
});
