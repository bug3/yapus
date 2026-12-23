import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { settingRequest } from '../../../hooks/codex/orchestra/commands/setting-request.ts';
import { currentSlot } from '../../../hooks/codex/orchestra/jobs/current-slot.ts';
import { snapshot } from '../../../hooks/codex/orchestra/jobs/ledger.ts';
import type { Invocation } from '../../../hooks/codex/orchestra/register.ts';
import type { Hook } from '../../../hooks/codex/session/read-hook.ts';
import { requireOwners } from '../../../hooks/codex/session/require-owners.ts';
import { readRecord } from '../../../hooks/shared/files/read-record.ts';
import { projectIdentity } from '../../../hooks/shared/history/project-identity.ts';
import { treeStamp } from '../../../hooks/shared/history/tree-stamp.ts';
import { openWork } from '../../../hooks/shared/history/work-record.ts';
import {
  codexKeys,
  machineStore,
  runtimeRoot,
} from '../../../hooks/shared/store/layout/machine-store.ts';
import { runGit } from '../../helpers/run-git.ts';
import { installYapus } from '../fixtures/install-yapus.ts';
import { type Lab, live, makeLab } from '../fixtures/make-lab.ts';
import { runScenario } from '../fixtures/run-scenario.ts';
import { runTurns } from '../fixtures/turns/run-turns.ts';
import { type Probe, type Step } from '../fixtures/start-provider.ts';
import { toolReplies } from '../fixtures/tool-replies.ts';

const NAMESPACE = 'mcp__yapus_orchestra';
const REQUEST = 'Orchestra requires an independent diff review';

function request(lab: Lab, initial: string): Invocation {
  return {
    call: 'call', args: {}, name: 'start', session: 'owner', initial, runtime: lab.root,
    profile: '', plugin: '', model: '', effort: '', mode: 'on', env: lab.env,
  };
}

test('reads the work slot of a session started in a project subdirectory', (t) => {
  const lab = makeLab(t);
  const project = projectIdentity(lab.cwd, lab.env);
  const store = { base: machineStore(lab.env.HOME ?? ''), project: project.id };
  const work = openWork(store, {
    source: { client: 'codex', session: 'owner', line: 1 }, task: 'cache', decisions: [],
    next: 'check', summary: 'ttl',
  }, { stamp: treeStamp(project, lab.env), remaining: 1 });

  assert.equal(currentSlot(request(lab, join(lab.cwd, 'src')))?.id, work.id);
});

test('refuses the work slot from another worktree of the project', (t) => {
  const lab = makeLab(t);
  const linked = join(lab.root, 'linked');
  const project = projectIdentity(lab.cwd, lab.env);
  const store = { base: machineStore(lab.env.HOME ?? ''), project: project.id };

  openWork(store, {
    source: { client: 'codex', session: 'owner', line: 1 }, task: 'cache', decisions: [],
    next: 'check', summary: 'ttl',
  }, { stamp: treeStamp(project, lab.env), remaining: 1 });
  runGit(['worktree', 'add', '-qb', 'feat/linked', linked], lab.cwd);

  assert.throws(() => currentSlot(request(lab, linked)), /original worktree/);
});

function selected(root: string, prompt: string): Hook {
  return {
    env: {}, input: { prompt, turn_id: 'turn' }, plugin: 'orchestra', version: '', root,
    dependencies: [], home: root, session: 'session', event: 'UserPromptSubmit',
    initial: root, runtime: root,
  };
}

test('registers the picker link of the switch skill as its request', (t) => {
  const { root } = makeLab(t);

  settingRequest(selected(root, `[$orchestra:switch](${ root }/skills/switch/SKILL.md) off`));

  assert.deepEqual(readRecord(join(root, 'orchestra/request.json')),
    { action: 'switch', turn: 'turn', choice: ['off'] });
});

test('registers the picker link of the bug-hunt skill as its request', (t) => {
  const { root } = makeLab(t);
  const link = `[$orchestra:bug-hunt](${ root }/skills/bug-hunt/SKILL.md)`;

  settingRequest(selected(root, `${ link } on --global`));

  assert.deepEqual(readRecord(join(root, 'orchestra/request.json')),
    { action: 'bug-hunt', turn: 'turn', choice: ['--global', 'on'] });
});

test('ignores a switch link to a skill file outside the plugin root', (t) => {
  const { root } = makeLab(t);

  settingRequest(selected(root, '[$orchestra:switch](/elsewhere/skills/switch/SKILL.md) off'));

  assert.equal(existsSync(join(root, 'orchestra/request.json')), false);
});

test('ignores a switch link to the file of another skill', (t) => {
  const { root } = makeLab(t);

  settingRequest(selected(root,
    `[$orchestra:switch](${ root }/skills/agent-limit/SKILL.md) off`));

  assert.equal(existsSync(join(root, 'orchestra/request.json')), false);
});

test('ignores the picker link of the switch skill with a number', (t) => {
  const { root } = makeLab(t);

  settingRequest(selected(root, `[$orchestra:switch](${ root }/skills/switch/SKILL.md) 5`));

  assert.equal(existsSync(join(root, 'orchestra/request.json')), false);
});

test('keeps the same user turn for all owners after automatic compaction', live, async (t) => {
  const lab = makeLab(t);
  const config = join(lab.codex, 'config.toml');
  const sessions = runtimeRoot(lab.env.HOME ?? '', codexKeys(lab.env));
  const steps: readonly Step[] = [
    'read', { text: 'fixture summary' },
    { namespace: NAMESPACE, name: 'status', args: { id: 'absent' } },
  ];
  const probe = await runScenario(lab, ({ messages }) => {
    // Check before SessionEnd removes the active receipts.
    const [thread] = readdirSync(sessions);

    requireOwners(join(sessions, thread ?? ''), lab.cwd,
      ['ordo', 'memento', 'orchestra', 'contextus', 'autonomia']);

    return steps[messages.length - 1] ?? 'finish';
  }, {
    install() {
      writeFileSync(config, `model_auto_compact_token_limit = 100\n${
        readFileSync(config, 'utf8') }`);
      installYapus(lab);
    },
  });

  assert.match(probe.messages[2] ?? '', /fixture summary/);
  assert.match(probe.messages[3] ?? '', /No such job in this session/, probe.log.slice(-800));
});

function shorten({ messages }: Probe): Step {
  const last = messages.at(-1) ?? '';

  if (!last.includes('fixture-task')) {
    return last.includes('Shorten the same answer') ? { text: 'DONE\nsrc/words.ts:1 evidence' }
      : { text: `DONE\n${ 'x'.repeat(12001) }` };
  }

  const replies = toolReplies(last);

  if (messages.length === 1) {
    return { namespace: NAMESPACE, name: 'start', args: {
      role: 'reader', criteria: 'Identify the export', paths: ['src/words.ts'],
    } };
  }

  if (replies.some((reply) => reply.state === 'completed' || reply.state === 'failed')) {
    return 'finish';
  }

  const id = replies[0]?.id;

  return typeof id === 'string'
    ? { namespace: NAMESPACE, name: 'result', args: { id } } : 'finish';
}

test('shortens a long reader return once in the same job', live, async (t) => {
  const lab = makeLab(t);
  const probe = await runScenario(lab, shorten, {
    install: () => installYapus(lab, 'orchestra'),
  });
  const jobs = runtimeRoot(lab.env.HOME ?? '', codexKeys(lab.env));
  const [thread] = readdirSync(jobs);
  const state = snapshot(join(jobs, thread ?? '', 'orchestra'));

  assert.equal(state.jobs.length, 1, probe.log.slice(-1000));
  assert.equal(state.jobs[0]?.text, 'DONE\nsrc/words.ts:1 evidence');
  assert.equal(state.jobs[0].shortened, true);
  assert.equal(probe.messages.filter((body) => !body.includes('fixture-task')).length, 2);
  const replies = toolReplies(probe.messages.at(-1) ?? '[]');

  assert.equal(replies.at(-1)?.state, 'completed');
  assert.equal(replies.at(-1)?.verdict, 'DONE');
});

const TASKS = [
  { prompt: 'fixture-task: change the words', cmd: 'yes a | head -148 > src/words.ts' },
  { prompt: 'fixture-task: repair the words', cmd: 'yes b | head -148 > src/words.ts' },
] as const;

// A session that runs the command of each task once and then does what each stop asks: it starts
// a diff-reviewer, waits for its answer and ends its turn. Every review returns REWORK.
function obey({ messages }: Probe): Step {
  const body = messages.at(-1) ?? '';

  if (!body.includes('fixture-task')) {
    return { text: 'REWORK\nsrc/words.ts:3 drops the last word' };
  }

  const task = TASKS.find(({ prompt, cmd }) => body.includes(prompt) && !body.includes(cmd));

  if (task !== undefined) {
    return { name: 'exec_command', args: { cmd: task.cmd } };
  }

  const replies = toolReplies(body);
  const started = replies.filter((reply) => reply.state === 'reserved');
  const done = replies.filter((reply) => reply.state === 'completed');

  if (started.length > done.length) {
    return { namespace: NAMESPACE, name: 'result', args: { id: started.at(-1)?.id } };
  }

  return body.split(REQUEST).length - 1 > started.length ? { namespace: NAMESPACE, name: 'start',
    args: { role: 'diff-reviewer', criteria: 'Keep every word.' } } : 'finish';
}

test('asks once for the review of a change over two later questions and again after a repair',
  live, async (t) => {
    const lab = makeLab(t);
    const [change, repair] = TASKS;
    const prompts = [change.prompt, 'what does the change do?', 'and why?', repair.prompt];
    const { entries } = await runTurns(lab, obey,
      { prompts, install: () => installYapus(lab, 'orchestra') });
    const sessions = runtimeRoot(lab.env.HOME ?? '', codexKeys(lab.env));
    const { jobs } = snapshot(join(sessions, readdirSync(sessions)[0] ?? '', 'orchestra'));
    const stops = entries.filter(({ event }) => event === 'stop');
    const notices = stops.filter(({ kind }) => kind === 'warning');

    assert.deepEqual(stops.filter(({ text }) => text.startsWith(REQUEST)).map(({ turn }) => turn),
      [0, 3]);
    assert.deepEqual(jobs.map(({ role, verdict }) => [role, verdict]),
      [['diff-reviewer', 'REWORK'], ['diff-reviewer', 'REWORK']]);
    assert.deepEqual(notices.map(({ turn }) => turn), [1, 2]);
    assert.equal(notices[0]?.text, 'Orchestra: No APPROVE covers this change. Its review '
      + `returned REWORK on src/words.ts:3 (job ${ jobs[0]?.id ?? '' }).`);
  });
