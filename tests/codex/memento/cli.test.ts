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
