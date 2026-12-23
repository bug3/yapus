import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { execWithInput } from '../../../hooks/shared/spawn/spawn-with-input.ts';
import { SOURCE } from '../../../hooks/codex/package/resolve-plugins.ts';
import { appendDecisionRow } from '../../../hooks/shared/decisions/append-decision-row.ts';
import { writeRecord } from '../../../hooks/shared/files/write-record.ts';
import { continueWork } from '../../../hooks/shared/handoff/continue-work.ts';
import { describeSession } from '../../../hooks/shared/handoff/describe-session.ts';
import { readIntent } from '../../../hooks/shared/handoff/read-intent.ts';
import { searchSessions } from '../../../hooks/shared/handoff/search-sessions.ts';
import { projectIdentity } from '../../../hooks/shared/history/project-identity.ts';
import { listWork } from '../../../hooks/shared/history/work-record.ts';
import {
  codexRuntime, machineStore, stateRoot,
} from '../../../hooks/shared/store/layout/machine-store.ts';
import { installYapus } from '../fixtures/install-yapus.ts';
import { type Lab, live, makeLab } from '../fixtures/make-lab.ts';
import { runScenario } from '../fixtures/run-scenario.ts';

const PROMPT = "Geçenlerde Claude'da önbelleği değiştiriyorduk, devam edelim.";
const TIME = '2026-12-14T12:00:00Z';

function claude(lab: Lab, session: string, prompt: string): string {
  return execWithInput(process.execPath, [join(SOURCE, 'hooks/claude/memento/remember/main.ts')], {
    cwd: lab.cwd, env: { ...lab.env, CLAUDE_PROJECT_DIR: lab.cwd, CLAUDE_PLUGIN_DATA:
      join(lab.root, 'claude/plugins/data/memento-inline') },
    input: JSON.stringify({ session_id: session, prompt }), encoding: 'utf8', timeout: 5000,
  });
}

function scenario(t: TestContext) {
  const lab = makeLab(t);
  const { cwd, env } = lab;
  const base = machineStore(join(lab.root, 'home'));
  const store = { base, project: projectIdentity(cwd, env).id };
  const owner = { cwd, env, client: 'claude', session: 'old-cache', remaining: 1 } as const;
  // Claude Code and Codex record decisions in the one machine store under HOME.
  const record = join(lab.root, 'home/.yapus/user-data/decisions');
  const id = appendDecisionRow(record, {
    kind: 'typed', project: cwd, session: 'old-cache', choice: '10', quote: '10',
    question: 'TTL', quoteTime: TIME,
  }, TIME);

  claude(lab, 'old-cache', 'Önbellek süresi 10 olsun');
  claude(lab, 'old-cache', 'Unrelated second task');
  continueWork(owner, ['checkpoint', 'ttl', '1', 'cache.ts changed', 'cleanup', id]);

  const [work] = listWork(store);

  assert.ok(work !== undefined);
  appendDecisionRow(record, {
    kind: 'correction', project: cwd, session: 'old-cache', choice: '20', quote: '20',
    corrects: id, quoteTime: '2026-12-15T12:00:00Z',
  }, '2026-12-15T12:00:00Z');

  return { lab, store, work, owner };
}

test('a descriptive search and an exact id return only the selected task and its correction',
  (t) => {
    const { lab, owner } = scenario(t);
    const parsed = readIntent(PROMPT);

    assert.ok(parsed !== undefined);
    const first = describeSession(lab.cwd, parsed, lab.env);

    assert.ok(first !== undefined);
    assert.match(first, /cleanup/);
    assert.match(first, /2026-12:2/);
    assert.match(first, /"budget":1/);
    assert.doesNotMatch(first, /Unrelated/);
    const exact = { client: 'claude', id: owner.session } as const;

    assert.equal(describeSession(lab.cwd, exact, lab.env), first);
    assert.deepEqual(searchSessions(lab.cwd, { client: 'codex', id: owner.session }, lab.env), []);
  });

test('a Claude checkpoint names a decision from Claude Code\'s own store', (t) => {
  const { lab, work } = scenario(t);

  assert.deepEqual(work.point.decisions, ['2026-12:1']);
  assert.match(describeSession(lab.cwd, { client: 'claude', id: 'old-cache' }, lab.env) ?? '',
    /"choice":"10"/);
});

test('equal matches never choose the newest session or write anything', (t) => {
  const { lab, store } = scenario(t);

  claude(lab, 'other-cache', 'Önbellek süresi 12');
  const query = { client: 'claude', query: 'önbellek' } as const;
  const before = listWork(store);
  const choices = describeSession(lab.cwd, query, lab.env) ?? '';

  assert.match(choices, /Ask which/);
  assert.match(choices, /old-cache/);
  assert.match(choices, /other-cache/);
  assert.deepEqual(listWork(store), before);
});

test('one job crosses Claude, two Codex threads and Claude without restoring a spent right',
  (t) => {
    const { lab, store, work, owner } = scenario(t);
    const { cwd, env } = lab;
    const cli = { client: 'codex', session: 'cli', env, cwd } as const;
    const app = { ...cli, session: 'desktop' };
    const back = { ...owner, session: 'back' };
    const claim = ['claim', 'claude', 'old-cache', 'ttl'];

    assert.throws(() => continueWork(cli, claim), /Read only/);
    continueWork(owner, ['release', work.id, '1']);
    writeFileSync(join(cwd, 'dirty'), 'manual');
    assert.match(continueWork(cli, claim), /"retest":true/);
    const dir = join(cwd, '.yapus/sessions/codex/2026-12');

    mkdirSync(dir, { recursive: true });

    const log = (session: string) => {
      writeFileSync(join(dir, `15T12-00-00Z_${ session }.jsonl`),
        JSON.stringify({ time: TIME, client: 'codex', session, prompt: 'cache task' }));
    };

    log('cli');
    log('desktop');
    continueWork(cli, ['release', work.id, '2']);
    continueWork(app, ['claim', 'codex', 'cli', 'ttl']);
    continueWork(app, ['release', work.id, '3']);
    continueWork(back, ['claim', 'codex', 'desktop', 'ttl']);
    const jobs = listWork(store);

    assert.equal(jobs.length, 1);
    assert.equal(jobs[0]?.remaining, 1);
    assert.equal(jobs[0].generation, 4);
    assert.deepEqual(jobs[0].sessions.map((entry) => entry.session),
      ['old-cache', 'cli', 'desktop', 'back']);
  });

test('a Codex claim waits for the repository run marker to clear', (t) => {
  const { lab, work, owner, store } = scenario(t);
  const { cwd, env } = lab;
  const marker = join(projectIdentity(cwd, env).common, 'yapus-codex-afk');
  const session = 'cli';
  const claim = () => execFileSync(process.execPath,
    [join(SOURCE, 'hooks/codex/memento/commands/main.ts'), 'handoff', 'claim', 'claude',
      'old-cache', 'ttl'],
    { cwd, env: { ...env, CODEX_THREAD_ID: session }, encoding: 'utf8', timeout: 10000,
      stdio: 'pipe' });

  writeRecord(join(codexRuntime(env, session), 'memento/active.json'),
    { format: 1, initial: cwd, turn: 'turn' });
  continueWork(owner, ['release', work.id, '1']);
  writeRecord(marker, { root: cwd, id: 'run' });
  assert.throws(claim, { status: 2, stderr: /AFK run/u });
  assert.equal(listWork(store)[0]?.released, true);
  unlinkSync(marker);
  assert.match(claim(), /"generation":2/u);
});

test('a Codex claim waits for a Claude run in another profile to end', (t) => {
  const { lab, work, owner } = scenario(t);
  const { cwd, env } = lab;
  const cli = { client: 'codex', session: 'cli', cwd, env } as const;
  const claim = () => continueWork(cli, ['claim', 'claude', 'old-cache', 'ttl']);
  const state = stateRoot(String(env.HOME), {
    harness: 'claude', profile: 'other', origin: 'inline',
  });
  const path = join(state, 'sessions/other-run/autonomia/afk.json');

  continueWork(owner, ['release', work.id, '1']);
  writeRecord(path, { workRoot: cwd });
  assert.throws(claim, /AFK run/u);
  writeRecord(path, { workRoot: cwd, endedAt: TIME });
  writeRecord(join(state, 'sessions/unrelated/autonomia/afk.json'),
    { projectRoot: makeLab(t).cwd });
  assert.match(claim(), /"generation":2/u);
});

test('a session that released a task is told another session must claim it first', (t) => {
  const { lab, work, owner } = scenario(t);
  const cli = { client: 'codex', session: 'cli', env: lab.env, cwd: lab.cwd } as const;
  const claim = ['claim', 'claude', 'old-cache', 'ttl'];

  continueWork(owner, ['release', work.id, '1']);
  assert.throws(() => continueWork(owner, ['checkpoint', 'ttl', '1', 'again', 'cleanup']),
    /This session released the task/);
  continueWork(cli, claim);
  continueWork(cli, ['release', work.id, '2']);
  assert.throws(() => continueWork(cli, claim), /This session released the task/);
});

test('the installed CLI finds a Claude hook log and the Claude hook finds its reply',
  live, async (t) => {
    const { lab } = scenario(t);
    const probe = await runScenario(lab, ['finish'], {
      prompt: PROMPT, install: () => installYapus(lab, 'memento'),
    });

    assert.match(probe.messages[0] ?? '', /cleanup/);
    const reply = claude(lab, 'return', "Codex'te önbelleği konuşmuştuk, devam edelim");

    assert.match(reply, /Handoff to claude/);
    assert.match(reply, /historical data/);
  });
