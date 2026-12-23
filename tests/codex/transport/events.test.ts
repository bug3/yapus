import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { RULE } from '../fixtures/install-probe.ts';
import { live, makeLab } from '../fixtures/make-lab.ts';
import { runScenario } from '../fixtures/run-scenario.ts';

test('E7 a read delivers the entire rule before a later patch', live, async (t) => {
  const probe = await runScenario(makeLab(t), ['read', 'patch', 'finish']);

  assert.deepEqual(probe.edited, [false, false, true], probe.log);
  assert.deepEqual(probe.messages.map((message) => message.includes(RULE)), [false, true, true]);
});

test('E7 untrusted hooks supply no rules even when the patch succeeds', live, async (t) => {
  const probe = await runScenario(makeLab(t), ['read', 'patch', 'finish'], { control: true });

  assert.deepEqual(probe.edited, [false, false, true], probe.log);
  assert.deepEqual(probe.events, []);
  assert.equal(probe.messages.join('').includes(RULE), false);
});

test('E8 allowing a first patch makes the context arrive too late', live, async (t) => {
  const probe = await runScenario(makeLab(t), ['patch', 'finish']);

  assert.deepEqual(probe.edited, [false, true], probe.log);
  assert.deepEqual(probe.messages.map((message) => message.includes(RULE)), [false, true]);
});

test('E8 denying once makes the rule visible before the write', live, async (t) => {
  const lab = makeLab(t);

  writeFileSync(join(lab.root, 'home/retry'), '');

  const probe = await runScenario(lab, ['patch', 'patch', 'finish']);

  assert.deepEqual(probe.edited, [false, false, true], probe.log);
  assert.equal(probe.messages[1]?.includes(RULE), true, probe.messages[1]?.slice(-500));
});

test('E9 a native child has its own prompt and the second spawn is blocked', live, async (t) => {
  const lab = makeLab(t);
  let hasRead = false;
  const probe = await runScenario(lab, ({ messages }) => {
    const last = messages.at(-1) ?? '';

    if (last.includes('fixture-task')) {
      if ((last.match(/"spawn_agent"/g) ?? []).length < 2) {
        return 'spawn';
      }

      // The run ends with the parent, so the parent stays until the child has read.
      return hasRead ? 'finish' : { name: 'exec_command', args: { cmd: 'sleep 1' } };
    }

    hasRead ||= last.includes('exec_command');

    return hasRead ? 'finish' : 'read';
  });

  assert.equal(probe.events.filter((event) => event === 'SubagentStart').length, 1, probe.log);
  assert.ok(probe.messages.some((message) => message.includes('fixture-limit')));
  assert.ok(probe.messages.some((message) => message.includes('fixture-child')
    && !message.includes('fixture-task') && message.includes(RULE)));
});

test('E10 read only denies both a patch and a shell write', live, async (t) => {
  const lab = makeLab(t);
  const probe = await runScenario(lab, ['patch', 'write', 'finish'], { readOnly: true });

  assert.deepEqual(probe.edited, [false, false, false], probe.log);
  assert.match(probe.messages.join(''), /read-only sandbox/i);
  assert.match(probe.messages.join(''), /operation not permitted|permission denied|read-only file/i);
  assert.equal(existsSync(join(lab.cwd, 'unexpected')), false);
});

test('E11 MCP receives the session and call IDs from the client', live, async (t) => {
  const lab = makeLab(t);
  const probe = await runScenario(lab, ['probe', 'finish']);

  assert.match(probe.messages[1]?.slice(-340) ?? '', /fixture-mcp/, probe.log);
  const bridge = readFileSync(join(lab.root, 'home/bridge'), 'utf8');
  const events = readFileSync(join(lab.root, 'home/events'), 'utf8');
  const session = /"session_id":"([^"]+)"/.exec(events)?.[1];

  assert.ok(session !== undefined && bridge.includes(session), bridge);
  assert.match(bridge, /"callId":"call_fixture_1"/);
  assert.match(bridge, /"sandbox_mode":"workspace-write"/);
  assert.match(bridge, /"plugin_id":"beta@lab"/);
  assert.match(bridge, /"threadId":/);
  assert.match(events, /"tool_name":"mcp__labtool__probe"/);
  assert.match(events, /"tool_use_id":"call_fixture_1"/);
});

test('E12 a Stop continuation has no second prompt event', live, async (t) => {
  const lab = makeLab(t);

  writeFileSync(join(lab.root, 'home/continue'), '');

  const probe = await runScenario(lab, ['finish', 'finish']);

  assert.equal(probe.events.filter((event) => event === 'UserPromptSubmit').length, 1);
  assert.equal(probe.events.filter((event) => event === 'Stop').length, 2, probe.log);
  assert.match(probe.messages[1] ?? '', /<hook_prompt/);
});
