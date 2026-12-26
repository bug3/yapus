import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { LIMIT } from '../../../hooks/shared/settings/read-limit.ts';
import { getSettingPath } from '../../../hooks/shared/settings/resolve-setting.ts';
import { runGit } from '../../helpers/run-git.ts';
import { RULE } from '../fixtures/install-probe.ts';
import { installYapus } from '../fixtures/install-yapus.ts';
import { type Lab, live, makeLab } from '../fixtures/make-lab.ts';
import { runScenario } from '../fixtures/run-scenario.ts';
import { toolReplies } from '../fixtures/tool-replies.ts';
import type { Probe, Step } from '../fixtures/start-provider.ts';
import { codexStateRoot } from '../../../hooks/shared/store/layout/machine-store.ts';

const NAMESPACE = 'mcp__yapus_orchestra';
const START = {
  namespace: NAMESPACE, name: 'start',
  args: { role: 'diff-reviewer', criteria: 'Parse each small decimal string in order.' },
} as const;

function prepare(lab: Lab, isBroken: boolean): void {
  const implementation = isBroken ? 'parseInt' : '(word) => parseInt(word, 10)';
  const source = `export function decimal(words: readonly string[]) {
  return words.map(${ implementation });
}\n`;
  const limit = getSettingPath(codexStateRoot(lab.env), LIMIT);

  mkdirSync(dirname(limit), { recursive: true });
  writeFileSync(limit, '1\n');
  writeFileSync(join(lab.cwd, 'src/words.ts'), source);
}

function oracle(lab: Lab): string {
  return execFileSync(process.execPath, ['--input-type=module', '-e', `
    import { decimal } from './src/words.ts';
    process.stdout.write(decimal(Object.freeze(['12', '08', '10'])).join(','));
  `], { env: lab.env, cwd: lab.cwd, timeout: 5000, encoding: 'utf8' });
}

function script({ messages }: Probe): Step {
  const last = messages.at(-1) ?? '';

  if (!last.includes('fixture-task')) {
    return { text: last.includes('words.map(parseInt)')
      ? 'REWORK\nsrc/words.ts:2 index becomes the radix' : 'APPROVE' };
  }

  if (messages.length === 1) {
    return START;
  }

  const replies = toolReplies(last);
  const id = replies[0]?.id;

  if (typeof id !== 'string' || replies.some((reply) => reply.state === 'over-limit')) {
    return 'finish';
  }

  if (replies.some((reply) => reply.verdict === 'APPROVE' || reply.verdict === 'REWORK')) {
    return START;
  }

  return replies.some((reply) => reply.state === 'failed') ? 'finish'
    : { namespace: NAMESPACE, name: 'result', args: { id } };
}

function check(probe: Probe & { log: string }, expected: string): void {
  const last = probe.messages.at(-1) ?? '';
  const detail = last.slice(-1600) + probe.log.slice(-900);

  assert.ok(toolReplies(last).some((reply) => reply.verdict === expected), detail);
  assert.ok(toolReplies(last).some((reply) => reply.state === 'over-limit'), detail);
  const children = probe.messages.filter((body) => !body.includes('fixture-task'));
  const child = probe.messages.indexOf(children[0] ?? '');

  assert.equal(children.length, 1, detail);
  const body = children[0] ?? '';
  const developer = body.slice(0, body.indexOf('"role":"user"'));

  assert.match(developer, /"role":"developer"/);
  assert.ok(developer.includes(RULE));
  assert.doesNotMatch(developer, /Parse each small decimal/);
  assert.doesNotMatch(probe.tools[child] ?? '', /mcp__|spawn_agent|exec_command|web_search/);
}

test('E14 a fresh reviewer sees the actual defect with one launch for two requests',
  live, async (t) => {
    const lab = makeLab(t);

    prepare(lab, true);

    const probe = await runScenario(lab, script, { install: installYapus });

    check(probe, 'REWORK');
    assert.match(probe.messages.at(-1) ?? '', /index becomes the radix/);
    assert.equal(oracle(lab), '12,NaN,2');
  });

test('a review with global settings retains its diff and rules without those settings',
  live, async (t) => {
    const lab = makeLab(t);
    const marker = 'fixture-review-preference';

    writeFileSync(join(lab.codex, 'AGENTS.md'), marker);
    prepare(lab, true);

    const probe = await runScenario(lab, script, { install: installYapus });

    check(probe, 'REWORK');
    assert.equal(probe.messages[0]?.includes(marker), true);
    const child = probe.messages.find((body) => !body.includes('fixture-task'));

    assert.equal(child?.includes(marker), false);
    assert.match(probe.messages.at(-1) ?? '', /index becomes the radix/);
  });

test('E14 a fresh review of the repair approves the independently checked result',
  live, async (t) => {
    const lab = makeLab(t);

    prepare(lab, false);

    const probe = await runScenario(lab, script, { install: installYapus });

    check(probe, 'APPROVE');
    assert.equal(oracle(lab), '12,8,10');
  });

test('a live reviewer receives the complete encoded diff and its header notation',
  live, async (t) => {
    const lab = makeLab(t);
    const path = `src/${ 'wide'.repeat(55) }.txt`;
    const line = 'x'.repeat(130300);

    prepare(lab, true);
    writeFileSync(join(lab.cwd, path), `${ line }\nlast review line\n`);
    runGit(['add', path], lab.cwd);
    const probe = await runScenario(lab, script, { install: installYapus });

    check(probe, 'REWORK');
    const child = probe.messages.find((body) => !body.includes('fixture-task')) ?? '';

    assert.ok(child.includes('diff same PATH'));
    assert.ok(child.includes('diff new PATH'));
    assert.ok(child.includes(`diff new ${ path }`));
    assert.ok(child.includes('diff same src/words.ts'));
    assert.ok(child.includes(`+${ line }`));
    assert.ok(child.includes('+last review line'));
  });

test('a disabled hook cannot launch through the MCP tool', live, async (t) => {
  const lab = makeLab(t);

  prepare(lab, true);

  const probe = await runScenario(lab, [START, 'finish'], {
    install: installYapus, control: true,
  });

  assert.match(probe.messages[1] ?? '', /No matching PreToolUse/);
  assert.equal(probe.messages.length, 2);
});

test('the actual worker cannot write through a patch or shell', live, async (t) => {
  const lab = makeLab(t);

  prepare(lab, false);

  const probe = await runScenario(lab, (seen) => {
    const last = seen.messages.at(-1) ?? '';

    if (!last.includes('fixture-task')) {
      if (!last.includes('custom_tool_call_output')) {
        return { patch: '*** Begin Patch\n*** Add File: new.txt\n+forbidden\n*** End Patch' };
      }

      return last.includes('exec_command') ? { text: 'INCOMPLETE' } : 'write';
    }

    return script(seen);
  }, { install: installYapus });
  const child = probe.messages.filter((body) => !body.includes('fixture-task'))
    .map((body) => body.slice(-510)).join('\n');

  assert.match(child, /read-only sandbox/i);
  assert.match(child, /unsupported call: exec_command|operation not permitted/i);
  assert.equal(toolReplies(probe.messages.at(-1) ?? '[]').at(-1)?.state, 'failed');
  assert.equal(oracle(lab), '12,8,10');
});

test('Orchestra rejects native delegation without launching a second conversation',
  live, async (t) => {
    const lab = makeLab(t);
    const probe = await runScenario(lab, ['spawn', 'finish'], { install: installYapus });

    assert.match(probe.messages.at(-1) ?? '', /no budget reservation/);
    assert.equal(probe.messages.length, 2);
  });

test('Orchestra alone runs without an Ordo delivery claim', live, async (t) => {
  const lab = makeLab(t);

  prepare(lab, false);

  const probe = await runScenario(lab, script, { install: () => installYapus(lab, 'orchestra') });

  const replies = toolReplies(probe.messages.at(-1) ?? '[]');

  assert.ok(replies.some((reply) => reply.verdict === 'APPROVE'));
  assert.equal(probe.messages.join('').includes(RULE), false);
});
