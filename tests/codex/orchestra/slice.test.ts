import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { snapshot } from '../../../hooks/codex/orchestra/jobs/ledger.ts';
import { author } from '../../../hooks/codex/orchestra/jobs/observe-proposal.ts';
import { sliceState } from '../../../hooks/codex/orchestra/plans/slice-state.ts';
import { runGit } from '../../helpers/run-git.ts';
import { installYapus } from '../fixtures/install-yapus.ts';
import { live, makeLab, PATCH } from '../fixtures/make-lab.ts';
import { runScenario } from '../fixtures/run-scenario.ts';
import type { Probe, Step } from '../fixtures/start-provider.ts';
import { toolReplies } from '../fixtures/tool-replies.ts';

const PLAN = '.yapus/plans/2026-12/cache/plan.md';
const FILE = 'src/words.ts';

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
      args: { role: 'finisher', paths: [FILE], plan: PLAN, slice, criteria } };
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
    const directory = join(lab.root, 'home/.yapus/runtime/codex', session, 'orchestra');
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
