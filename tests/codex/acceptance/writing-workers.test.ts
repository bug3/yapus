import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';
import { test } from 'node:test';
import { snapshot } from '../../../hooks/codex/orchestra/jobs/ledger.ts';
import { author } from '../../../hooks/codex/orchestra/jobs/observe-proposal.ts';
import { codexRuntime } from '../../../hooks/shared/store/layout/machine-store.ts';
import { getGitEnv, runGit } from '../../helpers/run-git.ts';
import { installYapus } from '../fixtures/install-yapus.ts';
import { type Lab, live, makeLab, PATCH } from '../fixtures/make-lab.ts';
import { runScenario } from '../fixtures/run-scenario.ts';
import type { Step } from '../fixtures/start-provider.ts';
import { toolReplies } from '../fixtures/tool-replies.ts';

const FOLDER = { ...live, skip: live.skip !== false || process.platform !== 'darwin' } as const;
const NAMESPACE = 'mcp__yapus_orchestra';
const FILE = 'src/words.ts';
const SECOND = 'src/second.ts';
const PLAN = '.yapus/plans/2026-12/cache/plan.md';
const CHECK = 'git rev-parse --show-toplevel --absolute-git-dir HEAD';
const RUNNER = { role: 'runner', criteria: 'Report the checkout', command: CHECK } as const;
const BUILDER = { role: 'builder', criteria: 'Mark words', paths: [FILE] } as const;
const EDIT = `echo '// words' >> ${ FILE } && git commit -qm words -- ${ FILE }`;

function install(lab: Lab) {
  // The runner's effort ceiling is below the fixture model's only advertised effort.
  const path = join(lab.codex, 'models.json');
  const catalog = readFileSync(path, 'utf8');

  writeFileSync(path, catalog.replace('"supported_reasoning_levels": [',
    '"supported_reasoning_levels": [{"effort":"low","description":"Lab"},'));
  installYapus(lab, 'orchestra');
}

function start(args: Readonly<Record<string, unknown>>) {
  return { namespace: NAMESPACE, name: 'start', args };
}

function shell(cmd: string) {
  return { name: 'exec_command', args: { cmd } };
}

function worker(body: string, command: string): Step {
  if (body.includes('independent plan-reviewer')) {
    return { text: 'GO\nplan.md:1 names the intended files' };
  }

  if (body.includes('Return one apply_patch')) {
    return { text: PATCH };
  }

  if (body.includes('"function_call_output"')) {
    return { text: body.includes('Process exited with code 0') ? 'DONE\nexit: 0' : 'BLOCKED' };
  }

  return shell(body.includes('Mark second')
    ? `echo '// second' > ${ SECOND } && git add ${ SECOND } && git commit -qm second`
    : command);
}

async function exercise(
  lab: Lab, first: Step | ((thread: string) => Step),
  command: string | { readonly readOnly: true },
) {
  const probe = await runScenario(lab, ({ messages }, thread) => {
    const body = messages.at(-1) ?? '';

    if (messages.length === 1) {
      return typeof first === 'function' ? first(thread) : first;
    }

    if (!body.includes('fixture-task')) {
      return worker(body, typeof command === 'string' ? command : CHECK);
    }

    const replies = toolReplies(body);
    const pending = replies.find(({ id }) => {
      const latest = replies.findLast((reply) => reply.id === id);

      return latest?.state === 'reserved' || latest?.state === 'running';
    });

    if (pending !== undefined) {
      return { namespace: NAMESPACE, name: 'result', args: { id: pending.id } };
    }

    return replies.at(-1)?.verdict === 'GO' ? start({
      role: 'finisher', criteria: 'Mark words', paths: [FILE], plan: PLAN, slice: 'S1',
    }) : 'finish';
  }, { install, readOnly: typeof command !== 'string' });
  const session = /"thread_id":"([^"]+)"/.exec(probe.log)?.[1];

  assert.ok(session !== undefined, probe.log.slice(-1400));
  const directory = join(codexRuntime(lab.env, session), 'orchestra');
  const replies = toolReplies(probe.messages.at(-1) ?? '[]');
  const jobs = snapshot(directory).jobs.map((job) => ({
    ...job, reply: replies.findLast((reply) => reply.id === job.id),
  }));

  assert.ok(jobs.length > 0, probe.log.slice(-1400));

  return { jobs, directory, messages: probe.messages };
}

type Work = Awaited<ReturnType<typeof exercise>>['jobs'][number];

function landing(lab: Lab, job: Work) {
  const { folder, id, reply } = job;
  const ref = `refs/yapus/jobs/${ id }`;
  const base = runGit(['rev-parse', 'HEAD'], lab.cwd).trim();

  assert.equal(reply?.verdict, 'COMMITTED', job.text);
  assert.ok(folder !== undefined);
  assert.equal(folder.base, base);
  assert.equal(runGit(['rev-parse', '--absolute-git-dir'], folder.tree).trim(), folder.git);
  assert.notEqual(folder.git, join(lab.cwd, '.git'));
  const head = runGit(['rev-parse', 'HEAD'], folder.tree).trim();

  assert.notEqual(head, base);
  assert.equal(runGit(['rev-parse', ref], lab.cwd).trim(), head);
  const command = reply.land;

  assert.ok(typeof command === 'string'
    && command.endsWith(`git cherry-pick --no-commit -Xno-renames ${ base }..${ head }`));

  return () => execFileSync('sh', ['-c', command], {
    cwd: lab.cwd, env: getGitEnv(process.env), timeout: 10000,
  });
}

test('two builders commit in separate clones and both ranges land on the original checkout',
  FOLDER, async (t) => {
    const lab = makeLab(t);
    const [one, two] = (await exercise(lab, { batch: [
      start(BUILDER), start({ role: 'builder', criteria: 'Mark second', paths: [SECOND] }),
    ] }, EDIT)).jobs;

    assert.ok(one !== undefined && two !== undefined);
    const first = landing(lab, one);
    const second = landing(lab, two);

    assert.notEqual(one.folder?.tree, two.folder?.tree);
    assert.notEqual(one.folder?.git, two.folder?.git);
    assert.equal(runGit(['status', '--porcelain'], lab.cwd), '');
    first();
    second();
    assert.equal(runGit(['diff', '--cached', '--name-only'], lab.cwd), `${ SECOND }\n${ FILE }\n`);
    assert.match(runGit(['show', `:${ FILE }`], lab.cwd), /\/\/ words\n$/);
    assert.equal(runGit(['show', `:${ SECOND }`], lab.cwd), '// second\n');
  });

test('a finisher owns the staged change after its approved slice lands', FOLDER, async (t) => {
  const project = makeLab(t);
  const lab = { ...project, cwd: join(project.root, 'linked') };
  const plan = join(project.cwd, PLAN);
  const steps = [{ id: 'S1', files: [FILE], needs: [] }];

  runGit(['worktree', 'add', '-qb', 'feat/linked', lab.cwd], project.cwd);
  mkdirSync(dirname(plan), { recursive: true });
  writeFileSync(plan,
    ['# Plan', '', '```yapus-slices', JSON.stringify(steps), '```', ''].join('\n'));
  const { directory, jobs, messages } = await exercise(lab,
    start({ role: 'plan-reviewer', paths: [PLAN], criteria: 'Check the slice' }), EDIT);
  const [review, writer] = jobs;

  assert.equal(review?.verdict, 'GO');
  assert.ok(writer !== undefined);
  assert.equal(writer.role, 'finisher');
  assert.ok(messages.some((body) => body.includes('independent finisher')
    && body.includes(JSON.stringify(`"plan":"${ plan }"`).slice(1, -1))
    && body.includes(JSON.stringify('"slice":"S1"').slice(1, -1))));
  assert.equal(runGit(['status', '--porcelain'], lab.cwd), '');
  landing(lab, writer)();
  assert.deepEqual(author(directory, [FILE], { initial: lab.cwd, env: lab.env }),
    { author: writer.id });
});

test('a runner reports the check from its own clone at the main HEAD', FOLDER, async (t) => {
  const lab = makeLab(t);
  const base = runGit(['rev-parse', 'HEAD'], lab.cwd).trim();
  const { jobs, messages, directory } = await exercise(lab, start(RUNNER), CHECK);
  const [runner] = jobs;

  assert.equal(runner?.reply?.verdict, 'DONE', runner?.text);
  const root = join(directory, 'workers', runner.id);
  const tree = join(root, 'tree');
  const git = join(root, 'git');

  assert.equal(existsSync(root), false);
  assert.ok(messages.some((body) => body.includes('independent runner')
    && body.includes(CHECK) && body.includes(tree) && body.includes(git) && body.includes(base)));
  assert.equal(runner.reply.text, `DONE\nexit: 0\n\nRan at commit ${ base }`);
  assert.equal(runner.reply.land, undefined);
  assert.equal(runGit(['status', '--porcelain'], lab.cwd), '');
});

async function refused(lab: Lab, command: string, reason: RegExp) {
  const { jobs } = await exercise(lab, start(BUILDER), command);

  checkRefusal(lab, jobs[0], reason);
}

function checkRefusal(lab: Lab, job: Work | undefined, reason: RegExp) {
  assert.ok(job?.reply !== undefined);
  assert.equal(job.reply.state, 'failed', job.text);
  assert.match(String(job.reply.text), reason);
  assert.match(String(job.reply.text), /^DONE$/m);
  assert.equal(job.reply.verdict, undefined);
  assert.equal(job.reply.land, undefined);
  assert.ok(job.folder !== undefined && existsSync(job.folder.tree));
  assert.equal(runGit(['status', '--porcelain'], lab.cwd), '');
}

test('a runner commit stays in its clone without a landing command', FOLDER, async (t) => {
  const lab = makeLab(t);
  const { jobs } = await exercise(lab, start({ ...RUNNER, command: EDIT }), EDIT);

  checkRefusal(lab, jobs[0], /outside the named paths/);
});

test('a reverted unnamed change still blocks a builder landing', FOLDER, async (t) => {
  const command = 'echo hidden > outside && git add outside && git commit -qm outside'
    + ` && git revert --no-edit HEAD && ${ EDIT }`;

  await refused(makeLab(t), command, /Changed outside the named paths: outside/);
});

test('a builder cannot land a replacement root', FOLDER, async (t) => {
  await refused(makeLab(t), `echo root >> ${ FILE } && git commit --amend -qam root`,
    /does not descend/);
});

test('a builder cannot land a merge confined to named files', FOLDER, async (t) => {
  await refused(makeLab(t), `${ EDIT } && merge=$(git commit-tree HEAD^{tree} -p HEAD^ -p HEAD`
    + ' -m merge) && git update-ref HEAD "$merge"', /merge/i);
});

test('global instructions send a builder to a proposal and keep runner work local',
  FOLDER, async (t) => {
    const lab = makeLab(t);

    writeFileSync(join(lab.codex, 'AGENTS.override.md'), 'global-fixture-marker');

    const { jobs, messages } = await exercise(lab, {
      batch: [start(BUILDER), start(RUNNER)],
    }, EDIT);
    const builder = jobs.find((job) => job.role === 'builder');
    const runner = jobs.find((job) => job.role === 'runner');
    const authorMessages = messages.filter((body) => !body.includes('fixture-task'));

    assert.equal(builder?.reply?.verdict, 'PROPOSAL', builder?.text);
    assert.equal(builder.reply.text, PATCH);
    assert.equal(builder.reply.land, undefined);
    assert.equal(authorMessages.length, 1);
    assert.equal(authorMessages[0]?.includes('global-fixture-marker'), false);
    assert.equal(runner?.reply?.state, 'failed');
    assert.match(String(runner.reply.text), /Run the check in the parent/v);
    assert.equal(runGit(['status', '--porcelain'], lab.cwd), '');
  });

test('a blank global file keeps the builder in a writing folder', FOLDER, async (t) => {
  const lab = makeLab(t);

  writeFileSync(join(lab.codex, 'AGENTS.md'), ' \t\n\u0085');

  const { jobs } = await exercise(lab, start(BUILDER), EDIT);

  assert.equal(jobs[0]?.reply?.verdict, 'COMMITTED', jobs[0]?.text);
});

test('a read-only parent gets a builder proposal and the runner check to run', live, async (t) => {
  const lab = makeLab(t);
  const { jobs, directory } = await exercise(lab, {
    batch: [start(BUILDER), start(RUNNER)],
  }, { readOnly: true });
  const builder = jobs.find((job) => job.role === 'builder');
  const runner = jobs.find((job) => job.role === 'runner');

  assert.equal(builder?.reply?.verdict, 'PROPOSAL', builder?.text);
  assert.equal(builder.reply.text, PATCH);
  assert.equal(builder.reply.folder, undefined);
  assert.equal(runner?.reply?.state, 'failed');
  assert.equal(runner.reply.text, 'Isolation unverified. Run the check in the parent with '
    + `$orchestra:status run -- ${ CHECK }`);
  assert.equal(existsSync(join(directory, 'workers')), false);
  assert.equal(runGit(['status', '--porcelain'], lab.cwd), '');
});

// The provider controls model output only. Forward the real worker's app-server traffic
// and intervene at thread/start, after dispatch listed siblings and before verification.
function intercept(lab: Lab, action: 'remove-sibling' | 'withhold-sandbox'): Lab {
  const bin = join(lab.root, 'bin');
  const proxy = join(bin, 'codex');
  const cli = execFileSync('/usr/bin/which', [lab.cli], {
    env: lab.env, encoding: 'utf8', timeout: 5000,
  }).trim();

  mkdirSync(bin);
  writeFileSync(proxy, `#!${ process.execPath }
const child = require('node:child_process').spawn(${ JSON.stringify(cli) }, process.argv.slice(2),
  { stdio: ['inherit', 'pipe', 'inherit'] });
require('node:readline').createInterface({ input: child.stdout }).on('line', (line) => {
  const packet = JSON.parse(line);
  if (packet.result?.sandbox?.type === 'workspaceWrite') {
    const marker = ${ JSON.stringify(join(lab.root, 'started')) };
    require('node:fs').writeFileSync(marker, packet.result.cwd);
    if (${ JSON.stringify(action) } === 'remove-sibling') {
      const sibling = require('node:path').resolve(packet.result.cwd, '../../finished');
      require('node:fs').rmdirSync(sibling);
    } else {
      delete packet.result.sandbox;
    }
  }
  console.log(JSON.stringify(packet));
});
`, { mode: 0o700 });

  return { ...lab, cli, env: { ...lab.env, CODEX_APP_RUNTIME_CLI_PATH: proxy,
    PATH: `${ bin }${ delimiter }${ lab.env.PATH ?? '' }` } };
}

test('a missing sandbox in the start reply gives one proposal and removes the clone',
  FOLDER, async (t) => {
    const lab = intercept(makeLab(t), 'withhold-sandbox');
    const { jobs, directory, messages } = await exercise(lab, start(BUILDER), EDIT);
    const [builder] = jobs;

    assert.equal(jobs.length, 1);
    assert.ok(builder !== undefined);
    const workers = join(directory, 'workers');

    assert.equal(readFileSync(join(lab.root, 'started'), 'utf8'),
      join(workers, builder.id, 'tree'));
    assert.equal(builder.reply?.verdict, 'PROPOSAL', builder.text);
    assert.equal(builder.fallbackReason, 'Isolation unverified: sandbox');
    assert.equal(builder.reply.text, PATCH);
    assert.equal(builder.reply.land, undefined);
    assert.deepEqual(readdirSync(workers), []);
    assert.equal(messages.some((body) => body.includes('Work only in the current folder')), false);
  });

test('removing a sibling during start preserves the builder clone', FOLDER, async (t) => {
  const lab = intercept(makeLab(t), 'remove-sibling');
  const { jobs, directory } = await exercise(lab, (thread) => {
    const sibling = join(codexRuntime(lab.env, thread), 'orchestra/workers/finished');

    mkdirSync(sibling, { recursive: true });

    return start(BUILDER);
  }, EDIT);
  const [builder] = jobs;

  assert.ok(builder !== undefined);
  assert.equal(existsSync(join(directory, 'workers/finished')), false);
  assert.equal(readFileSync(join(lab.root, 'started'), 'utf8'), builder.folder?.tree);
  landing(lab, builder)();
});
