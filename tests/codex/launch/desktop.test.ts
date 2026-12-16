import assert from 'node:assert/strict';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { delimiter, isAbsolute, join } from 'node:path';
import { test } from 'node:test';
import { runTurn } from '../../../hooks/codex/orchestra/worker/run-turn.ts';
import { installYapus } from '../fixtures/install-yapus.ts';
import { type Lab, live, makeLab } from '../fixtures/make-lab.ts';
import { runScenario } from '../fixtures/run-scenario.ts';
import type { Probe, Step } from '../fixtures/start-provider.ts';
import { toolReplies } from '../fixtures/tool-replies.ts';

function reader({ messages }: Probe): Step {
  const body = messages.at(-1) ?? '';
  const namespace = 'mcp__yapus_orchestra';

  if (!body.includes('fixture-task')) {
    return { text: 'DONE\nsrc/words.ts:1 firstLetters' };
  }

  if (messages.length === 1) {
    return { name: 'start', namespace, args: {
      role: 'reader', paths: ['src/words.ts'], criteria: 'Identify the export',
    } };
  }

  const reply = toolReplies(body).at(-1);

  return reply?.state === 'reserved' || reply?.state === 'running'
    ? { name: 'result', namespace, args: { id: reply.id } } : 'finish';
}

test('a slow CLI cannot start a server after the worker deadline', async (t) => {
  const { root, env, cwd, codex } = makeLab(t);
  const marker = join(root, 'opened');

  writeFileSync(join(cwd, 'codex'), [
    '#!/bin/sh', 'if [ "$1" = "--version" ]; then', '  sleep 0.3',
    '  echo "codex-cli 0.178.0"', 'else', `  touch "${ marker }"`, 'fi',
  ].join('\n'), { mode: 0o700 });
  const request = {
    client: '0.178.0', profile: codex, runtime: root, initial: cwd, session: 'parent',
    call: 'call', args: {}, name: 'start', model: 'isolated', effort: 'medium',
    mode: 'read-only', plugin: root,
    env: { ...env, PATH: `${ cwd }${ delimiter }${ env.PATH ?? '' }` },
  };

  await assert.rejects(runTurn(request, {
    selection: request, timeout: 50, input: 'limited', instructions: 'test',
    signal: new AbortController().signal, started: () => assert.fail(),
  }), /timed out/i);
  assert.equal(existsSync(marker), false);
});

function desktop(lab: Lab): Lab {
  const search = lab.env.PATH ?? '';
  const cli = isAbsolute(lab.cli) ? lab.cli : search.split(delimiter)
    .map((dir) => join(dir, lab.cli)).find((file) => existsSync(file));

  assert.ok(cli !== undefined);
  const bin = join(lab.root, 'bin');

  mkdirSync(bin);
  writeFileSync(join(bin, 'codex'), '#!/bin/sh\necho "codex-cli 0.100.0"\n', { mode: 0o700 });

  return { ...lab, cli, env: {
    ...lab.env, PATH: `${ bin }${ delimiter }${ search }`, CODEX_APP_RUNTIME_CLI_PATH: cli,
  } };
}

test('a desktop hook supplies the matching CLI when PATH names a different version',
  live, async (t) => {
    const lab = desktop(makeLab(t));
    const probe = await runScenario(lab, reader, { install: (profile) => {
      installYapus(profile, 'orchestra');
    } });
    const reply = toolReplies(probe.messages.at(-1) ?? '[]').at(-1);

    assert.equal(reply?.verdict, 'DONE', JSON.stringify(reply));
  });

test('the parent keeps its custom MCP servers while a fresh reader starts none',
  live, async (t) => {
    const lab = makeLab(t);
    const marker = join(lab.root, 'server-starts');
    const program = join(lab.root, 'sentinel.mjs');
    const bridge = join(import.meta.dirname, '../fixtures/bridge/main.ts');

    writeFileSync(program, [
      "import { appendFileSync } from 'node:fs';",
      `appendFileSync(${ JSON.stringify(marker) }, process.cwd() + '\\n');`,
      `await import(${ JSON.stringify(bridge) });`,
    ].join('\n'));
    let original = '';
    const probe = await runScenario(lab, reader, { install() {
      installYapus(lab, 'orchestra');
      appendFileSync(join(lab.codex, 'config.toml'), [
        '', '[mcp_servers.user_one]', 'command = "node"', `args = ["${ program }"]`,
        '[mcp_servers.user-two]', 'command = "node"', `args = ["${ program }"]`, '',
      ].join('\n'));
      original = readFileSync(join(lab.codex, 'config.toml'), 'utf8');
    } });
    const reply = toolReplies(probe.messages.at(-1) ?? '[]').at(-1);

    assert.equal(reply?.verdict, 'DONE', JSON.stringify(reply));
    const child = probe.messages.findIndex((text) => !text.includes('fixture-task'));

    assert.ok(child > 0);
    assert.match(probe.tools[0] ?? '', /mcp__user_one/);
    assert.doesNotMatch(probe.tools[child] ?? '', /mcp__|spawn_agent|exec_command/);
    const starts = readFileSync(marker, 'utf8').trim().split('\n');

    assert.equal(starts.length, 2);
    assert.deepEqual([...new Set(starts)], [lab.cwd]);
    assert.equal(readFileSync(join(lab.codex, 'config.toml'), 'utf8'), original);
  });
