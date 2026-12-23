import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';
import { test, type TestContext } from 'node:test';
import {
  type Job, reserve, settle, snapshot,
} from '../../../hooks/codex/orchestra/jobs/ledger.ts';
import { author, observeProposal } from '../../../hooks/codex/orchestra/jobs/observe-proposal.ts';
import { readPlan } from '../../../hooks/codex/orchestra/plans/read-plan.ts';
import { sliceState } from '../../../hooks/codex/orchestra/plans/slice-state.ts';
import { sources } from '../../../hooks/codex/orchestra/roles/sources.ts';
import { openWorker } from '../../../hooks/codex/orchestra/worker/open-worker.ts';
import type { Hook } from '../../../hooks/codex/session/read-hook.ts';
import { runGit } from '../../helpers/run-git.ts';
import { installYapus } from '../fixtures/install-yapus.ts';
import { BEFORE, live, makeLab, PATCH } from '../fixtures/make-lab.ts';
import { runScenario } from '../fixtures/run-scenario.ts';
import type { Probe, Step } from '../fixtures/start-provider.ts';
import { toolReplies } from '../fixtures/tool-replies.ts';
import { codexRuntime } from '../../../hooks/shared/store/layout/machine-store.ts';

const PLAN = '.yapus/plans/2026-12/cache/plan.md';
const FILE = 'src/words.ts';
const STEPS = [
  { id: 'S1', files: [FILE], needs: [] },
  { id: 'S2', files: ['tests/words.ts'], needs: ['S1'] },
];
const SCHEDULE = `# Plan\n\n\`\`\`yapus-slices\n${ JSON.stringify(STEPS) }\n\`\`\`\n`;
const AFTER = [
  'export function firstLetters(words: readonly string[]) {',
  '  return words.map((word) => word.slice(0, 1));', '}', '',
].join('\n');

const PROPOSED = { verdict: 'PROPOSAL', text: PATCH };

function linkedPlan(t: TestContext, text: string) {
  const lab = makeLab(t);
  const cwd = join(lab.root, 'linked');
  const where = { cwd, directory: join(lab.root, 'controller'), env: lab.env };

  runGit(['worktree', 'add', '-qb', 'feat/linked', cwd], lab.cwd);
  mkdirSync(join(lab.cwd, dirname(PLAN)), { recursive: true });
  writeFileSync(join(lab.cwd, PLAN), text);

  return { lab, where };
}

function grantGo(directory: string, paths: readonly string[], tree: string) {
  const job = reserve(directory, {
    call: `plan-review-${ tree }`, role: 'plan-reviewer', tree, generation: 1, limit: 10,
    capacity: 2, paths,
  });

  settle(directory, job.id, { state: 'completed', generation: 1, verdict: 'GO' });
}

function script({ messages, edited }: Probe): Step {
  const last = messages.at(-1) ?? '';
  const namespace = 'mcp__yapus_orchestra';
  const criteria = 'Check the initials function';
  const slice = 'S1';

  if (!last.includes('fixture-task')) {
    if (last.includes('independent plan-reviewer')) {
      return { text: 'GO\nplan.md:1 names the intended files' };
    }

    return last.includes('independent finisher') ? { text: PATCH } : { text: 'APPROVE' };
  }

  const reply = toolReplies(last).at(-1);

  if (messages.length === 1) {
    return { name: 'start', namespace,
      args: { role: 'plan-reviewer', paths: [PLAN], criteria } };
  }

  if (reply?.verdict === 'GO') {
    return { name: 'start', namespace,
      // An unavailable base keeps this test on the proposal route on macOS too.
      args: { role: 'finisher', paths: [FILE], plan: PLAN, slice, criteria, base: 'missing' } };
  }

  if (reply?.verdict === 'PROPOSAL') {
    return edited.at(-1) === true ? { name: 'start', namespace,
      args: { role: 'diff-reviewer', slice, criteria } } : 'patch';
  }

  if (reply?.state === 'reserved' || reply?.state === 'running') {
    return { name: 'result', namespace, args: { id: reply.id } };
  }

  return 'finish';
}

test('a real plan review, applied finisher proposal and fresh review share one slice',
  live, async (t) => {
    const lab = makeLab(t);
    const cwd = join(lab.root, 'linked');
    const { env } = lab;
    const plan = join(lab.cwd, PLAN);
    const steps = [
      { id: 'S1', files: [FILE], needs: [] },
      { id: 'S2', files: ['tests/words.ts'], needs: ['S1'] },
    ];

    runGit(['worktree', 'add', '-qb', 'feat/linked', cwd], lab.cwd);
    mkdirSync(dirname(plan), { recursive: true });
    writeFileSync(plan, `# Plan\n\n\`\`\`yapus-slices\n${ JSON.stringify(steps) }\n\`\`\`\n`);
    const probe = await runScenario({ ...lab, cwd }, script, {
      install: (client) => installYapus(client, 'orchestra'),
    });
    const session = /"thread_id":"([^"]+)"/.exec(probe.log)?.[1];

    assert.ok(session !== undefined);
    const directory = join(codexRuntime(lab.env, session), 'orchestra');
    const { jobs } = snapshot(directory);
    const [, writer, review] = jobs;

    assert.deepEqual(jobs.map((job) => job.verdict), ['GO', 'PROPOSAL', 'APPROVE'],
      probe.log.slice(-1400));
    assert.ok(writer !== undefined && review !== undefined);
    assert.equal(writer.planDigest, sliceState({ directory, cwd, env }, PLAN, 'S1').digest);
    assert.equal(review.author, writer.id);
    assert.notEqual(review.thread, writer.thread);
    const current = () => author(directory, [FILE], { initial: cwd, env });

    assert.deepEqual(current(), { author: writer.id });
    runGit(['add', FILE], cwd);
    assert.deepEqual(current(), { author: writer.id });
    appendFileSync(join(cwd, FILE), '// manual edit\n');
    assert.deepEqual(current(), {});
  });

test('keeps the author of a proposal applied from a cwd that names the project by a symlink',
  (t) => {
    const lab = makeLab(t);
    const link = join(lab.root, 'linked-project');
    const runtime = join(lab.root, 'runtime');
    const directory = join(runtime, 'orchestra');
    const writer = reserve(directory, {
      role: 'finisher', call: 'writer', tree: sources(lab.cwd, [FILE], true).tree,
      generation: 1, limit: 10, capacity: 2, paths: [FILE],
    });
    const hook: Hook = {
      env: lab.env, runtime, initial: lab.cwd, root: lab.root, home: lab.root,
      plugin: 'orchestra', version: '1', dependencies: [], session: 'test', event: 'PreToolUse',
      input: {
        tool_name: 'apply_patch', tool_input: { command: PATCH }, tool_use_id: 'call_1', cwd: link,
      },
    };

    symlinkSync(lab.cwd, link);
    settle(directory, writer.id, {
      state: 'completed', verdict: 'PROPOSAL', generation: 1, text: PATCH,
    });
    observeProposal(hook);
    writeFileSync(join(lab.cwd, FILE), AFTER);
    observeProposal({ ...hook, event: 'PostToolUse', input: {
      ...hook.input, tool_response: `Exit code: 0\nOutput:\nSuccess.\nM ${ FILE }\n`,
    } });

    assert.deepEqual(author(directory, [FILE], { initial: lab.cwd, env: lab.env }),
      { author: writer.id });
  });

test('names the last finisher that gave the same proposal as its author', (t) => {
  const lab = makeLab(t);

  applyPatch(lab, 'words.ts', PROPOSED);
  writeFileSync(join(lab.cwd, FILE), BEFORE);

  const { author: known, writer } = applyPatch(lab, 'words.ts', { ...PROPOSED, call: 'again' });

  assert.equal(known, writer);
});

test('keeps the author of a proposal applied from a subdirectory with its paths translated',
  (t) => {
    const { author: known, writer } = applyPatch(makeLab(t), 'words.ts', PROPOSED);

    assert.equal(known, writer);
  });

test('keeps the author of a proposal applied with absolute paths', (t) => {
  const lab = makeLab(t);

  const { author: known, writer } = applyPatch(lab, join(lab.cwd, FILE), PROPOSED);

  assert.equal(known, writer);
});

test('gives no author to a preview applied from beside its worker\'s questions', (t) => {
  const { author: known } = applyPatch(makeLab(t), 'words.ts', {
    verdict: 'QUESTIONS', text: 'QUESTIONS\nWhich library parses the words?', preview: PATCH,
  });

  assert.equal(known, undefined);
});

// The author on record after a finisher's job settled with the answer and the session applied
// PATCH, its file named by path.
function applyPatch(
  lab: ReturnType<typeof makeLab>, path: string,
  { call = 'writer', ...answer }: Pick<Job, 'verdict' | 'text' | 'preview'>
    & { readonly call?: string },
): { readonly author?: string; readonly writer: string } {
  const start = join(lab.cwd, 'src');
  const runtime = join(lab.root, 'runtime');
  const directory = join(runtime, 'orchestra');
  const writer = reserve(directory, {
    role: 'finisher', call, tree: sources(lab.cwd, [FILE], true).tree,
    generation: 1, limit: 10, capacity: 2, paths: [FILE],
  });
  const applied = PATCH.replace(`File: ${ FILE }`, `File: ${ path }`);
  const hook: Hook = {
    env: lab.env, runtime, initial: start, root: lab.root, home: lab.root,
    plugin: 'orchestra', version: '1', dependencies: [], session: 'test', event: 'PreToolUse',
    input: {
      tool_name: 'apply_patch', tool_input: { command: applied }, tool_use_id: 'call_1',
      cwd: start,
    },
  };

  settle(directory, writer.id, { state: 'completed', generation: 1, ...answer });
  observeProposal(hook);
  writeFileSync(join(lab.cwd, FILE), AFTER);
  observeProposal({ ...hook, event: 'PostToolUse', input: {
    ...hook.input, tool_response: `Exit code: 0\nOutput:\nSuccess.\nM ${ path }\n`,
  } });

  return {
    ...author(directory, [FILE], { initial: start, env: lab.env }), writer: writer.id,
  };
}

test('accepts a parent thread whose cwd names the project by a symlink', async (t) => {
  const lab = makeLab(t);
  const link = join(lab.root, 'linked-project');
  const bin = join(lab.root, 'bin');
  const replies = `{ "initialize": {}, "model/list": { "data": [] },
    "config/read": { "config": { "features": { "plugins": false, "hooks": false,
      "apps": false, "multi_agent": false, "multi_agent_v2": false, "memories": false,
      "shell_tool": false }, "agents": { "enabled": false }, "web_search": "disabled",
      "mcp_servers": {}, "model_provider": null, "service_tier": null } },
    "thread/read": { "thread": { "id": "parent", "cwd": ${ JSON.stringify(link) },
      "model": "isolated", "cliVersion": "0.178.0", "parentThreadId": null,
      "modelProvider": "openai" } } }`;
  const request = {
    profile: lab.codex, runtime: lab.root, initial: lab.cwd,
    session: 'parent', call: 'call', args: {}, name: 'start', model: 'isolated',
    effort: 'medium', mode: 'read-only', plugin: lab.root,
    env: { ...lab.env, PATH: `${ bin }${ delimiter }${ lab.env.PATH ?? '' }` },
  };

  symlinkSync(lab.cwd, link);
  mkdirSync(bin);
  // A stand-in app server: it answers the parent checks and lists no model.
  writeFileSync(join(bin, 'codex'), [
    `#!${ process.execPath }`,
    "if (process.argv[2] !== 'app-server') process.exit(1);",
    "require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {",
    `  const { id, method } = JSON.parse(line); const replies = ${ replies };`,
    '  console.log(JSON.stringify(replies[method] === undefined',
    "    ? { id, error: { message: 'unexpected ' + method } } : { id, result: replies[method] }));",
    '});',
  ].join('\n'), { mode: 0o700 });

  // Past the parent checks, the stand-in's empty model list is the first refusal.
  await assert.rejects(openWorker(request, {
    selection: request, instructions: 'test', signal: new AbortController().signal,
    started: () => assert.fail(),
  }, () => undefined), /model and effort are not available/);
});

test('reads the schedule of a plan written with CRLF line ends', (t) => {
  const lab = makeLab(t);
  const steps = [{ id: 'S1', files: [FILE], needs: [] }];

  mkdirSync(join(lab.cwd, dirname(PLAN)), { recursive: true });
  writeFileSync(join(lab.cwd, PLAN),
    `# Plan\r\n\r\n\`\`\`yapus-slices\r\n${ JSON.stringify(steps) }\r\n\`\`\`\r\n`);

  assert.deepEqual(readPlan(lab.cwd, PLAN).groups, [['S1']]);
});

test('names the missing schedule when a plan declares no slice', (t) => {
  const { where } = linkedPlan(t, `# Plan\n\nS1 changes ${ FILE }.\n`);

  assert.throws(() => sliceState(where, PLAN, 'S1'), {
    message: `The plan declares no slice. Declare S1 in a yapus-slices block of ${ PLAN }`,
  });
});

test('names the reviewed inputs when a change to one of them revokes the GO', (t) => {
  const { lab, where } = linkedPlan(t, SCHEDULE);
  const paths = [PLAN, FILE];

  grantGo(where.directory, paths, sources(lab.cwd, paths).tree);
  writeFileSync(join(lab.cwd, FILE), AFTER);

  assert.throws(() => sliceState(where, PLAN, 'S1'), {
    message: `The plan review's GO covers ${ PLAN }, ${ FILE }, and one of them changed since. `
      + 'Obtain a fresh GO before the first edit',
  });
});

test('names a completion that an edit of the plan hides from a dependent slice', (t) => {
  const { lab, where } = linkedPlan(t, SCHEDULE);

  grantGo(where.directory, [PLAN], sources(lab.cwd, [PLAN]).tree);
  const { records } = sliceState(where, PLAN, 'S1');

  mkdirSync(records, { recursive: true });
  writeFileSync(join(records, 'S1.json'), '{}\n');
  appendFileSync(join(lab.cwd, PLAN), '\nS1 landed.\n');
  grantGo(where.directory, [PLAN], sources(lab.cwd, [PLAN]).tree);

  assert.throws(() => sliceState(where, PLAN, 'S2'), {
    message: 'Land and verify dependency S1 before starting S2. A completion named S1 is '
      + 'recorded under another digest of plan.md, from an earlier revision of this plan or from '
      + 'another plan: an edit of plan.md hides earlier completions',
  });
});

test('names no hidden completion when no digest of the plan records the dependency', (t) => {
  const { lab, where } = linkedPlan(t, SCHEDULE);

  grantGo(where.directory, [PLAN], sources(lab.cwd, [PLAN]).tree);

  assert.throws(() => sliceState(where, PLAN, 'S2'), {
    message: 'Land and verify dependency S1 before starting S2',
  });
});
