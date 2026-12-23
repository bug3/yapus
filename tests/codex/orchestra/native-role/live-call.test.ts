import assert from 'node:assert/strict';
import { appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { snapshot } from '../../../../hooks/codex/orchestra/jobs/ledger.ts';
import { codexRuntime } from '../../../../hooks/shared/store/layout/machine-store.ts';
import { installYapus } from '../../fixtures/install-yapus.ts';
import { live, makeLab } from '../../fixtures/make-lab.ts';
import { nativeSteps, type Version } from '../../fixtures/native-steps.ts';
import { runScenario } from '../../fixtures/run-scenario.ts';
import type { Step } from '../../fixtures/start-provider.ts';
import { operatorSpawn } from './operator-spawn.ts';

async function operatorScenario(t: TestContext, version: Version): Promise<void> {
  const lab = makeLab(t);
  const bridge = join(import.meta.dirname, '../../fixtures/bridge/main.ts');
  let root: string | undefined;
  let parent = 0;
  let child = 0;
  const steps: readonly Step[] = ['probe', { text: 'missing' }, { text: 'DONE\nfixture-mcp' }];
  const probe = await runScenario(lab, ({ messages }, thread) => {
    root ??= thread;

    if (thread !== root) {
      return steps[child++] ?? 'finish';
    }

    const ids = nativeSteps.agentIds(messages.at(-1) ?? '');

    if (++parent === 1) {
      return nativeSteps.spawnCall(version, operatorSpawn);
    }

    return parent === 2 && ids.length > 0 ? nativeSteps.waitCall(version, ids) : 'finish';
  }, { version, install() {
    installYapus(lab, 'orchestra');
    appendFileSync(join(lab.codex, 'config.toml'), '\n[mcp_servers.labtool]\ncommand = "node"\n'
      + `args = [${ JSON.stringify(bridge) }]\n`);
  } });

  assert.match(readFileSync(join(lab.root, 'home/bridge'), 'utf8'), /probe/);
  assert.match(probe.messages.at(-1) ?? '', /DONE.*fixture-mcp/);
  assert.equal(child, 3);
  assert.ok(root !== undefined);
  const [job] = snapshot(join(codexRuntime(lab.env, root), 'orchestra')).jobs;

  assert.equal(job?.state, 'completed');
  assert.equal(job.verdict, 'DONE');
}

test('a v1 native operator calls labtool and corrects a missing verdict', live, async (t) => {
  await operatorScenario(t, 'v1');
});

test('a v2 native operator calls labtool and corrects a missing verdict', live, async (t) => {
  await operatorScenario(t, 'v2');
});
