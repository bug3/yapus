import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { diveReport, diveStore } from '../../../../hooks/codex/contextus/research/dive-store.ts';
import { plugin } from '../../../../hooks/codex/package/resolve-plugins.ts';
import { codexKeys, runtimeRoot } from '../../../../hooks/shared/store/layout/machine-store.ts';
import { installYapus } from '../../fixtures/install-yapus.ts';
import { live, makeLab } from '../../fixtures/make-lab.ts';
import { runScenario } from '../../fixtures/run-scenario.ts';
import type { Probe, Step } from '../../fixtures/start-provider.ts';
import { toolReplies } from '../../fixtures/tool-replies.ts';
import { PLAN, script } from './script.ts';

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
