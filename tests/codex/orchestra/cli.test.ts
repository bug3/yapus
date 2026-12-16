import assert from 'node:assert/strict';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { snapshot } from '../../../hooks/codex/orchestra/jobs/ledger.ts';
import { requireOwners } from '../../../hooks/codex/session/require-owners.ts';
import { installYapus } from '../fixtures/install-yapus.ts';
import { live, makeLab } from '../fixtures/make-lab.ts';
import { runScenario } from '../fixtures/run-scenario.ts';
import { type Probe, type Step } from '../fixtures/start-provider.ts';
import { toolReplies } from '../fixtures/tool-replies.ts';

const NAMESPACE = 'mcp__yapus_orchestra';

test('keeps the same user turn for all owners after automatic compaction', live, async (t) => {
  const lab = makeLab(t);
  const config = join(lab.codex, 'config.toml');
  const sessions = join(lab.root, 'home/.yapus/runtime/codex');
  const steps: readonly Step[] = [
    'read', { text: 'fixture summary' },
    { namespace: NAMESPACE, name: 'status', args: { id: 'absent' } },
  ];
  const probe = await runScenario(lab, ({ messages }) => {
    // Check before SessionEnd removes the active receipts.
    const [thread] = readdirSync(sessions);

    requireOwners(join(sessions, thread ?? ''), lab.cwd,
      ['ordo', 'memento', 'orchestra', 'contextus', 'autonomia']);

    return steps[messages.length - 1] ?? 'finish';
  }, {
    install() {
      writeFileSync(config, `model_auto_compact_token_limit = 100\n${
        readFileSync(config, 'utf8') }`);
      installYapus(lab);
    },
  });

  assert.match(probe.messages[2] ?? '', /fixture summary/);
  assert.match(probe.messages[3] ?? '', /No such job in this session/, probe.log.slice(-800));
});

function shorten({ messages }: Probe): Step {
  const last = messages.at(-1) ?? '';

  if (!last.includes('fixture-task')) {
    return last.includes('Shorten the same answer') ? { text: 'DONE\nsrc/words.ts:1 evidence' }
      : { text: `DONE\n${ 'x'.repeat(12001) }` };
  }

  const replies = toolReplies(last);

  if (messages.length === 1) {
    return { namespace: NAMESPACE, name: 'start', args: {
      role: 'reader', criteria: 'Identify the export', paths: ['src/words.ts'],
    } };
  }

  if (replies.some((reply) => reply.state === 'completed' || reply.state === 'failed')) {
    return 'finish';
  }

  const id = replies[0]?.id;

  return typeof id === 'string'
    ? { namespace: NAMESPACE, name: 'result', args: { id } } : 'finish';
}

test('shortens a long reader return once in the same job', live, async (t) => {
  const lab = makeLab(t);
  const probe = await runScenario(lab, shorten, {
    install: () => installYapus(lab, 'orchestra'),
  });
  const jobs = join(lab.root, 'home/.yapus/runtime/codex');
  const [thread] = readdirSync(jobs);
  const state = snapshot(join(jobs, thread ?? '', 'orchestra'));

  assert.equal(state.jobs.length, 1, probe.log.slice(-1000));
  assert.equal(state.jobs[0]?.text, 'DONE\nsrc/words.ts:1 evidence');
  assert.equal(state.jobs[0].shortened, true);
  assert.equal(probe.messages.filter((body) => !body.includes('fixture-task')).length, 2);
  const replies = toolReplies(probe.messages.at(-1) ?? '[]');

  assert.equal(replies.at(-1)?.state, 'completed');
  assert.equal(replies.at(-1)?.verdict, 'DONE');
});
