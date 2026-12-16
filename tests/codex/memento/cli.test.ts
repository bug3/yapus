import assert from 'node:assert/strict';
import { test } from 'node:test';
import { logs } from '../../../hooks/shared/handoff/session-log.ts';
import { installYapus } from '../fixtures/install-yapus.ts';
import { live, makeLab } from '../fixtures/make-lab.ts';
import { runScenario } from '../fixtures/run-scenario.ts';

test('records only the user event through Memento without Claude', live, async (t) => {
  const lab = makeLab(t);
  const probe = await runScenario(lab, ['finish'], {
    install: () => installYapus(lab, 'memento'),
  });

  assert.match(probe.messages[0] ?? '', /Yapus Memento/, probe.log);
  assert.deepEqual(logs(lab.cwd).map((log) => [log.client, log.records[0]?.prompt]),
    [['codex', 'fixture-task']]);
});

test('a real multi-file patch links only the plan an installed hook observed', live, async (t) => {
  const lab = makeLab(t);
  const patch = [
    '*** Begin Patch',
    '*** Add File: .yapus/plans/2026-12/demo/plan.md', '+# Demo',
    '*** Add File: notes.md', '+# Other', '*** End Patch',
  ].join('\n');

  await runScenario(lab, [{ patch }, 'finish'], { install: () => installYapus(lab, 'memento') });
  const records = logs(lab.cwd)[0]?.records ?? [];

  assert.deepEqual(records.map((entry) => entry.plan), [undefined, '2026-12/demo']);
});
