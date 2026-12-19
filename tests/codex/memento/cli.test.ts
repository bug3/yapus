import assert from 'node:assert/strict';
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { remember } from '../../../hooks/codex/memento/remember.ts';
import type { Hook } from '../../../hooks/codex/session/read-hook.ts';
import { handleEvent } from '../../../hooks/codex/session/run-hook.ts';
import type { Fields } from '../../../hooks/shared/files/read-record.ts';
import { logs } from '../../../hooks/shared/handoff/session-log.ts';
import { codexRuntime } from '../../../hooks/shared/store/layout/machine-store.ts';
import { installYapus } from '../fixtures/install-yapus.ts';
import { live, makeLab } from '../fixtures/make-lab.ts';
import { runScenario } from '../fixtures/run-scenario.ts';

const TIME = '2026-12-31T23:59:55Z';

function captured(t: TestContext) {
  const lab = makeLab(t);
  const home = join(lab.root, 'home');
  const hook: Hook = {
    runtime: codexRuntime(lab.env, 'session'), home, env: lab.env, root: lab.root, version: '1',
    session: 'session', plugin: 'memento', dependencies: [], initial: lab.cwd,
    event: 'SessionStart', input: {},
  };
  const send = (event: string, input: Fields) => handleEvent(
    { ...hook, event, input: { cwd: lab.cwd, turn_id: TIME, ...input } },
    (current) => remember(current, TIME),
  );
  const patch = (cwd: string, path: string) => send('PostToolUse', {
    cwd, tool_name: 'apply_patch',
    tool_input: { command: `*** Begin Patch\n*** Add File: ${ path }\n+# Cache\n*** End Patch` },
    tool_response: `Exit code: 0\nWall time: 0 seconds\nOutput:\nA ${ path }\n`,
  });

  send('SessionStart', {});
  send('UserPromptSubmit', { prompt: 'make a plan' });

  return { ...lab, patch };
}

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

test('a patch from a linked spelling of the project links its plan', (t) => {
  const { root, cwd, patch } = captured(t);
  const path = '.yapus/plans/2026-12/cache/plan.md';
  const link = join(root, 'link');

  symlinkSync(cwd, link);
  mkdirSync(dirname(join(cwd, path)), { recursive: true });
  writeFileSync(join(cwd, path), '# Cache\n');
  patch(link, path);

  assert.deepEqual(logs(cwd)[0]?.records.map((line) => line.plan), [undefined, '2026-12/cache']);
});

test('a plan path that a link leads out of the project links no plan', (t) => {
  const { root, cwd, patch } = captured(t);
  const outside = join(root, 'outside');

  mkdirSync(join(cwd, '.yapus/plans/2026-12'), { recursive: true });
  mkdirSync(outside);
  symlinkSync(outside, join(cwd, '.yapus/plans/2026-12/cache'));
  writeFileSync(join(outside, 'plan.md'), '# Cache\n');
  patch(cwd, '.yapus/plans/2026-12/cache/plan.md');

  assert.deepEqual(logs(cwd)[0]?.records.map((line) => line.plan), [undefined]);
});
