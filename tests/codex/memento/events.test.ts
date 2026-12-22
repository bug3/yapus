import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { checkCommand } from '../../../hooks/codex/orchestra/check-command.ts';
import { setOption } from '../../../hooks/codex/orchestra/commands/set-option.ts';
import { reserve } from '../../../hooks/codex/orchestra/jobs/ledger.ts';
import { invocation } from '../../../hooks/codex/orchestra/register.ts';
import type { Hook } from '../../../hooks/codex/session/read-hook.ts';
import { handleEvent } from '../../../hooks/codex/session/run-hook.ts';
import { codexRuntime, codexStateRoot } from '../../../hooks/shared/store/layout/machine-store.ts';
import { installYapus } from '../fixtures/install-yapus.ts';
import { type Lab, live, makeLab } from '../fixtures/make-lab.ts';
import { runScenario } from '../fixtures/run-scenario.ts';
import { toolReplies } from '../fixtures/tool-replies.ts';

const META = '_meta';
const TURN = 'x-codex-turn-metadata';

function addRules(lab: Lab): void {
  const dir = join(lab.cwd, '.yapus/memory/rules');
  const write = (name: string, event: string, extra = '') => {
    writeFileSync(join(dir, `${ name }.md`),
      `---\ndescription: "About ${ name }"\nevent: "${ event }"\n${ extra }---\n${ name }-body`);
  };

  mkdirSync(dir, { recursive: true });
  write('old', 'gh issue list', 'superseded-by: "open"\n');
  write('open', 'gh issue list');
  write('review', 'launch orchestra:reader');
  write('unrelated', 'launch orchestra:builder');
}

function fixture(t: TestContext) {
  const lab = makeLab(t);
  const home = join(lab.root, 'home');
  const runtime = codexRuntime(lab.env, 's');
  const input = { cwd: lab.cwd, turn_id: 'one' };
  const hook: Hook = {
    runtime, home, env: lab.env, root: lab.root, version: '1', session: 's',
    plugin: 'orchestra', dependencies: [], initial: lab.cwd, event: 'PreToolUse', input,
  };
  const start = (plugin: string) => {
    handleEvent({ ...hook, plugin, event: 'SessionStart' });
    handleEvent({ ...hook, plugin, event: 'UserPromptSubmit' });
  };

  addRules(lab);
  start('orchestra');

  return { hook, start, input };
}

test('passes a project rule once per context, only on a matching active turn', async (t) => {
  const { hook, start, input } = fixture(t);
  const call = (command: string) => checkCommand({ ...hook,
    input: { ...input, tool_name: 'Bash', tool_input: { command } } });

  assert.equal(await call('gh issue list'), undefined);
  start('memento');
  assert.equal(await call('echo gh issue list'), undefined);
  const output = JSON.stringify(await call('pwd && gh issue list'));

  assert.match(output, /open-body/);
  assert.doesNotMatch(output, /old-body|review-body|unrelated-body/);
  const again = JSON.stringify(await call('gh issue list'));

  assert.doesNotMatch(again, /open-body/);
  assert.match(again, /About open/);
  start('memento');
  assert.match(JSON.stringify(await call('gh issue list')), /open-body/);
  handleEvent({ ...hook, event: 'UserPromptSubmit', input: { ...input, turn_id: 'two' } });
  assert.equal(await call('gh issue list'), undefined);
});

test('an event rule reaches the main thread as a rule, with no order to ignore it', async (t) => {
  const { hook, start, input } = fixture(t);
  const call = () => checkCommand({ ...hook,
    input: { ...input, tool_name: 'Bash', tool_input: { command: 'gh issue list' } } });
  const rule = 'Memory rule .yapus/memory/rules/open.md applies to this call:';

  start('memento');
  assert.deepEqual(await call(), { hookSpecificOutput: {
    hookEventName: 'PreToolUse', additionalContext: `${ rule }\nopen-body`,
  } });
  assert.deepEqual(await call(), { hookSpecificOutput: {
    hookEventName: 'PreToolUse', additionalContext: `${ rule } About open Read the file.`,
  } });
});

test('only a reserved launch hands its matching event rule to the parent', async (t) => {
  const { hook, start, input } = fixture(t);
  const call = () => checkCommand({ ...hook, event: 'PostToolUse',
    input: { ...input, tool_name: 'mcp__yapus_orchestra__start', tool_use_id: 'call',
      tool_input: { role: 'reader' } } });

  start('memento');
  assert.equal(await call(), undefined);
  reserve(join(hook.runtime, 'orchestra'), {
    call: 'call', role: 'reader', limit: 1, capacity: 1, tree: 't', generation: 1,
  });
  const output = JSON.stringify(await call());

  assert.match(output, /review-body/);
  assert.doesNotMatch(output, /unrelated-body|open-body/);
});

test('registers status, result, cancel and reconnect calls with the switch off, never a launch',
  async (t) => {
    const { hook, input } = fixture(t);
    const root = join(hook.home, 'codex/plugins/cache/yapus/orchestra/1');
    const env = { ...hook.env, PLUGIN_ROOT: root };
    const turn = {
      model: 'isolated', thread_id: 's', session_id: 's', turn_id: 'one',
      workspaces: { [hook.initial]: {} }, reasoning_effort: 'medium', codex_version: '0.178.0',
      sandbox_mode: 'read-only',
    };
    const call = async (name: string, id: string) => {
      const args = { id };
      const meta = {
        sessionId: 's', threadId: 's', callId: name, plugin_id: 'orchestra@yapus', [TURN]: turn,
      };

      await checkCommand({ ...hook, root, input: {
        ...input, tool_name: `mcp__yapus_orchestra__${ name }`, tool_use_id: name,
        tool_input: args, model: 'isolated',
        transcript_path: join(hook.home, 'codex/sessions/s'),
      } });

      return invocation({ name, arguments: args, [META]: meta }, env).name;
    };

    mkdirSync(root, { recursive: true });
    setOption({ dataDir: codexStateRoot(hook.env), sessionId: 's' }, 'switch', ['off']);
    assert.equal(await call('status', 'job'), 'status');
    assert.equal(await call('result', 'dive-1'), 'result');
    assert.equal(await call('cancel', 'dive-1'), 'cancel');
    assert.equal(await call('reconnect', 'job'), 'reconnect');
    await assert.rejects(call('start', 'job'), /No matching PreToolUse registration/);
    await assert.rejects(call('dive', 'job'), /No matching PreToolUse registration/);
  });

test('installed hooks deliver event rules to the main thread without leaking to the reader',
  live, async (t) => {
    const lab = makeLab(t);

    addRules(lab);
    writeFileSync(join(lab.cwd, 'gh'), '#!/bin/sh\nprintf fixture\n', { mode: 0o700 });
    const namespace = 'mcp__yapus_orchestra';
    const probe = await runScenario(lab, ({ messages }) => {
      const last = messages.at(-1) ?? '';

      if (!last.includes('fixture-task')) {
        return { text: 'DONE\nsrc/words.ts:1' };
      }

      if (messages.length === 1) {
        return { name: 'exec_command', args: { cmd: './gh issue list' } };
      }

      const response = toolReplies(last).at(-1);

      if (response === undefined) {
        return { name: 'start', namespace,
          args: { role: 'reader', paths: ['src/words.ts'], criteria: 'Find the export' } };
      }

      return response.state === 'completed' || response.state === 'failed' ? 'finish'
        : { name: 'result', namespace, args: { id: response.id } };
    }, { install: () => installYapus(lab) });
    const parent = probe.messages.filter((text) => text.includes('fixture-task'));
    const child = probe.messages.filter((text) => !text.includes('fixture-task'));

    assert.doesNotMatch(parent[0] ?? '', /open-body|review-body/);
    assert.ok(parent[1]?.includes('open-body') === true, probe.log.slice(-900));
    assert.ok(parent.at(-1)?.includes('review-body') === true, probe.log.slice(-900));
    assert.equal(child.length, 1);
    assert.doesNotMatch(child[0] ?? '', /open-body|review-body/);
    assert.ok(probe.messages.every((text) => !/old-body|unrelated-body/.test(text)));
  });
