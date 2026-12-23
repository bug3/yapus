import assert from 'node:assert/strict';
import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { type Job, snapshot } from '../../../../hooks/codex/orchestra/jobs/ledger.ts';
import { codexRuntime } from '../../../../hooks/shared/store/layout/machine-store.ts';
import { installYapus } from '../../fixtures/install-yapus.ts';
import { live, makeLab } from '../../fixtures/make-lab.ts';
import { nativeSteps, type Version, VERSIONS } from '../../fixtures/native-steps.ts';
import { runScenario } from '../../fixtures/run-scenario.ts';
import type { Step } from '../../fixtures/start-provider.ts';
import { operatorSpawn } from './operator-spawn.ts';

// The parent's script: its first step, then a step built from the children's ids, then the end.
async function liveJobs(t: TestContext, version: Version, options: {
  readonly first: Step; readonly next: (ids: readonly string[]) => Step;
  readonly child: readonly Step[]; readonly config?: string;
}): Promise<readonly Job[]> {
  const lab = makeLab(t);
  const children = new Map<string, number>();
  let root: string | undefined;
  let parent = 0;

  await runScenario(lab, ({ messages }, thread) => {
    root ??= thread;

    if (thread !== root) {
      const index = children.get(thread) ?? 0;

      children.set(thread, index + 1);

      return options.child[index] ?? 'finish';
    }

    const ids = nativeSteps.agentIds(messages.at(-1) ?? '');

    if (++parent === 1) {
      return options.first;
    }

    return parent === 2 && ids.length > 0 ? options.next(ids) : 'finish';
  }, { version, install() {
    installYapus(lab, 'orchestra');
    appendFileSync(join(lab.codex, 'config.toml'), options.config ?? '');
  } });

  assert.ok(root !== undefined);

  return snapshot(join(codexRuntime(lab.env, root), 'orchestra')).jobs;
}

// Two operators in one response under a cap of one thread; the first child still runs when the
// second spawn asks for a thread.
function capRun(version: Version) {
  return {
    first: { batch: [nativeSteps.spawnCall(version, operatorSpawn),
      nativeSteps.spawnCall(version, { ...operatorSpawn, task_name: 'second' })] },
    next: (ids: readonly string[]) => nativeSteps.waitCall(version, ids),
    child: [{ name: 'exec_command', args: { cmd: 'sleep 3' } }, { text: 'DONE\nfixture-child' }],
    config: '\n[agents]\nmax_threads = 1\n',
  } as const;
}

// One operator whose child sleeps until the parent stops it.
function interruptRun(version: Version) {
  return {
    first: nativeSteps.spawnCall(version, operatorSpawn),
    next: ([id]: readonly string[]) => nativeSteps.stopCall(version, String(id)),
    child: [{ name: 'exec_command', args: { cmd: 'sleep 20' } }, { text: 'DONE\nlate' }],
  } as const;
}

for (const version of VERSIONS) {
  test(`a ${ version } spawn past Codex's thread cap frees its place`, live, async (t) => {
    const jobs = await liveJobs(t, version, capRun(version));

    assert.deepEqual(jobs.map((job) => job.state), ['completed', 'failed']);
    assert.match(String(jobs[1]?.text), /thread limit/);
  });

  test(`a ${ version } interrupt ends its running operator`, live, async (t) => {
    const jobs = await liveJobs(t, version, interruptRun(version));

    assert.deepEqual(jobs.map((job) => job.state), ['cancelled']);
  });
}
