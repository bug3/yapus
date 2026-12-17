import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { test } from 'node:test';
import { plugin, SOURCE } from '../../../hooks/codex/package/resolve-plugins.ts';
import { readDecisionRows } from '../../../hooks/shared/decisions/read-decision-rows.ts';
import { activate, preview, rollback } from '../../../hooks/shared/history/activate.ts';
import { logs } from '../../../hooks/shared/handoff/session-log.ts';
import { projectIdentity } from '../../../hooks/shared/history/project-identity.ts';
import { listWork } from '../../../hooks/shared/history/work-record.ts';
import { claudeSession } from '../fixtures/claude/claude-session.ts';
import { installYapus } from '../fixtures/install-yapus.ts';
import { makeLab } from '../fixtures/make-lab.ts';
import { runScenario } from '../fixtures/run-scenario.ts';

const BOTH = {
  timeout: 120000,
  skip: (process.env.YAPUS_CLAUDE_LIVE !== '1' || process.env.YAPUS_CODEX_LIVE !== '1')
    && 'opt in with YAPUS_CLAUDE_LIVE=1 and YAPUS_CODEX_LIVE=1',
} as const;

test('installed Claude and Codex chats hand one checkpoint back with both original clients',
  BOTH, async (t) => {
    const lab = makeLab(t);
    const { cwd } = lab;
    const config = join(lab.root, 'home/.claude');
    const env = { ...lab.env, CLAUDE_CONFIG_DIR: config };
    const store = {
      base: join(lab.root, 'home/.yapus'), project: projectIdentity(cwd, env).id,
    };
    const initial = await claudeSession(lab, SOURCE, {
      arm: 'yapus', steps: [], prompt: "fixture-task Önbellek süresi 10 dakika. Codex'e devret",
      markers: ['checkpoint TASK PROMPT_LINE'],
    });

    assert.deepEqual(initial.requests[0]?.matched, ['checkpoint TASK PROMPT_LINE']);
    const [source] = logs(cwd);

    assert.ok(source?.client === 'claude');
    const { version } = plugin('memento');
    const claude = join(config, 'plugins/cache/yapus/memento', version,
      'runtime/claude/memento/handoff/main.ts');
    const transfer = (session: string, ...args: string[]) => execFileSync(process.execPath,
      [claude, session, '--plugin-data', join(config, 'plugins/data/memento-yapus'), ...args],
      { cwd, env, timeout: 5000, encoding: 'utf8' });

    const legacy = join(config, '.yapus/decisions');
    const record = join(config, 'plugins/cache/yapus/memento', version,
      'runtime/claude/memento/decisions/record/main.ts');

    execFileSync(process.execPath, [record, legacy, join(config, '.yapus/state/yapus'),
      source.session, cwd, 'decide', '--question', 'TTL', '--choice', 'ten-minutes',
      '--quote', '10 dakika'], { cwd, env, timeout: 5000 });
    const origin = { home: join(lab.root, 'home'), config, origin: 'yapus' };
    const proposed = preview(origin);

    assert.equal(proposed.decisions, 1);
    const active = activate(origin, proposed.digest);
    const id = readDecisionRows(legacy).rows[0]?.id;

    assert.ok(id !== undefined);
    transfer(source.session, 'checkpoint', 'cache', '1', 'claude-checked-ttl', 'cleanup', id);
    const [work] = listWork(store);

    assert.ok(work !== undefined);
    transfer(source.session, 'release', work.id, '1');
    const program = join(lab.codex, 'plugins/cache/yapus/memento', version,
      'hooks/codex/memento/commands/main.ts');
    const command = (args: string) => ({
      name: 'exec_command', args: { cmd: `node "${ program }" ${ args }` },
    });
    const probe = await runScenario({ ...lab, env }, [
      command(`handoff claim claude ${ source.session } cache`),
      command(`record correct --corrects ${ id } --choice twenty-minutes --quote "20 dakika"`),
      command('handoff checkpoint cache 1 codex-checked-expiry finish'),
      command(`handoff release ${ work.id } 2`),
      'finish',
    ], {
      install: installYapus,
      store: 'writable',
      prompt: "Claude'da önbelleği değiştiriyorduk. 20 dakika. Devam edelim",
    });

    assert.ok(probe.messages[0]?.includes('claude-checked-ttl') === true);
    assert.ok(probe.messages[0].includes('ten-minutes'));
    assert.equal(readDecisionRows(legacy).rows.length, 1);
    const [middle] = listWork(store);

    assert.equal(middle?.generation, 2, probe.log.slice(-900));
    assert.equal(middle.released, true, probe.log.slice(-900));
    assert.equal(middle.point.summary, 'codex-checked-expiry');
    const thread = middle.sessions[1]?.session;

    assert.ok(thread !== undefined);
    const markers = [
      'Handoff to claude', 'codex-checked-expiry', 'claim codex SESSION', 'twenty-minutes',
    ];
    const back = await claudeSession(lab, SOURCE, {
      arm: 'yapus', installed: true, steps: [], markers,
      prompt: `fixture-task Continue Codex session ${ thread }`,
    });

    assert.deepEqual(back.requests[0]?.matched, markers);
    const last = logs(cwd).find((log) =>
      log.client === 'claude' && log.session !== source.session);

    assert.ok(last !== undefined);
    transfer(last.session, 'claim', 'codex', thread, 'cache');
    const result = listWork(store);

    assert.equal(result.length, 1);
    assert.equal(result[0]?.generation, 3);
    assert.equal(result[0].remaining, work.remaining);
    assert.equal(result[0].point.source.session, source.session);
    assert.equal(result[0].sessions.at(-1)?.session, last.session);
    transfer(last.session, 'release', work.id, '3');
    rollback(origin, active.id);
    const { rows } = readDecisionRows(legacy);

    assert.deepEqual(rows.map((row) => row.kind), ['typed', 'correction']);
    assert.equal(rows[1]?.kind === 'correction' && rows[1].corrects, id);
  });
