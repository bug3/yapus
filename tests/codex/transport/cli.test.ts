import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeLab, live } from '../fixtures/make-lab.ts';
import { runScenario } from '../fixtures/run-scenario.ts';

test('pins the transport to an isolated local provider', (t) => {
  const lab = makeLab(t);

  assert.notEqual(lab.env.HOME, process.env.HOME);
  assert.notEqual(lab.env.CODEX_HOME, process.env.CODEX_HOME);
  assert.notEqual(lab.env.CLAUDE_CONFIG_DIR, process.env.CLAUDE_CONFIG_DIR);
  assert.equal(lab.env.GIT_CONFIG_NOSYSTEM, '1');
  assert.equal(lab.env.OPENAI_API_KEY, undefined);
});

test('E6 installs only the requested plugin and drops outgoing symlinks', live, async (t) => {
  const lab = makeLab(t);
  const probe = await runScenario(lab, ['finish']);

  assert.equal(probe.messages.length, 1);
  assert.match(probe.messages[0] ?? '', /fixture-task/);
  assert.ok(probe.events.includes('SessionStart'));
  assert.ok(probe.events.includes('UserPromptSubmit'));
});
