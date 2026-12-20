import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { SOURCE } from '../../../hooks/codex/package/resolve-plugins.ts';
import { continueWork } from '../../../hooks/shared/handoff/continue-work.ts';
import { projectIdentity } from '../../../hooks/shared/history/project-identity.ts';
import { treeStamp } from '../../../hooks/shared/history/tree-stamp.ts';
import { listWork, type Work } from '../../../hooks/shared/history/work-record.ts';
import {
  getHarnessDirectory, getSessionPath,
} from '../../../hooks/shared/sessions/get-session-path.ts';
import { machineStore } from '../../../hooks/shared/store/layout/machine-store.ts';
import { type Lab, makeLab } from '../fixtures/make-lab.ts';

const CLAUDE_SOURCE = 'bcfc0480-a925-4e0b-8873-8c7c8be351de';
const CODEX_SOURCE = 'codex-source';
const TIME = '2026-12-20T10:00:00Z';

// A project whose task a Claude Code session or a Codex thread checkpointed
// and released, with the hooks and the handoff command of both clients.
function scenario(t: TestContext) {
  const lab = makeLab(t);
  const { cwd } = lab;
  const env: NodeJS.ProcessEnv = {
    ...lab.env, CLAUDE_PROJECT_DIR: cwd,
    CLAUDE_PLUGIN_DATA: join(lab.root, 'claude/plugins/data/memento-inline'),
  };
  const store = { base: machineStore(String(env.HOME)), project: projectIdentity(cwd, env).id };
  const handoff = (session: string, ...args: string[]) => spawnSync(process.execPath,
    [join(SOURCE, 'hooks/claude/memento/handoff/main.ts'), session, ...args],
    { cwd, env, encoding: 'utf8', timeout: 10000 });
  const claude = (session: string, prompt: string) => spawnSync(process.execPath,
    [join(SOURCE, 'hooks/claude/memento/remember/main.ts')], {
      cwd, env, encoding: 'utf8', timeout: 10000,
      input: JSON.stringify({ session_id: session, prompt }),
    }).stdout;

  return { lab, env, store, handoff, claude, work: () => onlyWork(store) };
}

function onlyWork(store: { base: string; project: string }): Work {
  const [work, other] = listWork(store);

  assert.ok(work !== undefined && other === undefined);

  return work;
}

// The task of a Codex thread, checkpointed with the evidence of a check on
// the current tree, as the Codex command takes it from orchestra, and released.
function codexTask(lab: Lab, env: NodeJS.ProcessEnv, exit: number): void {
  writeCodexLog(lab, CODEX_SOURCE, 'Önbellek süresi 10');
  const tree = treeStamp(projectIdentity(lab.cwd, env), env).digest;
  const owner = {
    client: 'codex', session: CODEX_SOURCE, cwd: lab.cwd, env, remaining: 1,
    evidence: { command: 'npm test', exit, tree },
  } as const;

  continueWork(owner, ['checkpoint', 'ttl', '1', 'cache changed', 'cleanup']);
  continueWork(owner, ['release', String(listWork({
    base: machineStore(String(env.HOME)), project: projectIdentity(lab.cwd, env).id,
  })[0]?.id), '1']);
}

// The log of a Codex thread whose lines are the typed prompts, a minute apart.
function writeCodexLog(lab: Lab, session: string, ...prompts: readonly string[]): void {
  const path = getSessionPath(getHarnessDirectory(lab.cwd, 'codex'), session, TIME);
  const lines = prompts.map((prompt, index) => JSON.stringify({
    time: `2026-12-20T10:0${ String(index) }:00Z`, client: 'codex', session, prompt,
  }));

  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${ lines.join('\n') }\n`);
}

test('a Claude checkpoint records the check it ran and a Codex claim needs no retest', (t) => {
  const { lab, env, handoff, claude, work } = scenario(t);
  const cli = { client: 'codex', session: 'cli', cwd: lab.cwd, env } as const;

  claude(CLAUDE_SOURCE, 'Önbellek süresi 10 olsun');
  const saved = handoff(CLAUDE_SOURCE, 'checkpoint', 'ttl', '1', 'cache changed', 'cleanup',
    '--', process.execPath, '-e', '');

  assert.deepEqual([saved.status, saved.stderr], [0, 'Check exited 0.\n']);
  assert.equal(work().point.check?.exit, 0);
  assert.equal(handoff(CLAUDE_SOURCE, 'release', work().id, '1').status, 0);
  assert.match(continueWork(cli, ['claim', 'claude', CLAUDE_SOURCE, 'ttl']), /"retest":false/);
});

test('a Claude checkpoint records a failed check and a Codex claim asks for a retest', (t) => {
  const { lab, env, handoff, claude, work } = scenario(t);
  const cli = { client: 'codex', session: 'cli', cwd: lab.cwd, env } as const;

  claude(CLAUDE_SOURCE, 'Önbellek süresi 10 olsun');
  const saved = handoff(CLAUDE_SOURCE, 'checkpoint', 'ttl', '1', 'cache changed', 'cleanup',
    '--', process.execPath, '-e', 'process.exit(3)');

  assert.deepEqual([saved.status, saved.stderr], [0, 'Check exited 3.\n']);
  assert.equal(work().point.check?.exit, 3);
  handoff(CLAUDE_SOURCE, 'release', work().id, '1');
  assert.match(continueWork(cli, ['claim', 'claude', CLAUDE_SOURCE, 'ttl']), /"retest":true/);
});

test('a Claude check that changes the tree is recorded as failed with its cause', (t) => {
  const { handoff, claude, work } = scenario(t);

  claude(CLAUDE_SOURCE, 'Önbellek süresi 10 olsun');
  const saved = handoff(CLAUDE_SOURCE, 'checkpoint', 'ttl', '1', 'cache changed', 'cleanup',
    '--', process.execPath, '-e', 'require("node:fs").writeFileSync("changed", "")');

  assert.deepEqual([saved.status, saved.stderr],
    [0, 'Check counts as exit 2. The checked tree changed. Run again.\n']);
  assert.equal(work().point.check?.exit, 2);
});

test('a Claude check that fails and changes the tree keeps its own exit', (t) => {
  const { handoff, claude, work } = scenario(t);

  claude(CLAUDE_SOURCE, 'Önbellek süresi 10 olsun');
  const saved = handoff(CLAUDE_SOURCE, 'checkpoint', 'ttl', '1', 'cache changed', 'cleanup',
    '--', process.execPath, '-e',
    'require("node:fs").writeFileSync("changed", ""); process.exit(3)');

  assert.deepEqual([saved.status, saved.stderr], [0, 'Check exited 3.\n']);
  assert.equal(work().point.check?.exit, 3);
});

test('a Claude check that a signal ends is recorded as failed with its cause', (t) => {
  const { handoff, claude, work } = scenario(t);

  claude(CLAUDE_SOURCE, 'Önbellek süresi 10 olsun');
  const saved = handoff(CLAUDE_SOURCE, 'checkpoint', 'ttl', '1', 'cache changed', 'cleanup',
    '--', process.execPath, '-e', 'process.kill(process.pid, "SIGKILL")');

  assert.deepEqual([saved.status, saved.stderr],
    [0, 'Check counts as exit 2. Ended by SIGKILL.\n']);
  assert.equal(work().point.check?.exit, 2);
});

test('a Claude check that does not start is recorded as failed with its cause', (t) => {
  const { handoff, claude, work } = scenario(t);

  claude(CLAUDE_SOURCE, 'Önbellek süresi 10 olsun');
  const saved = handoff(CLAUDE_SOURCE, 'checkpoint', 'ttl', '1', 'cache changed', 'cleanup',
    '--', 'yapus-no-such-check');

  assert.deepEqual([saved.status, saved.stderr],
    [0, 'Check counts as exit 2. spawnSync yapus-no-such-check ENOENT\n']);
  assert.equal(work().point.check?.exit, 2);
});

test('a Claude checkpoint with nothing after -- is refused and opens no task', (t) => {
  const { store, handoff, claude } = scenario(t);

  claude(CLAUDE_SOURCE, 'Önbellek süresi 10 olsun');
  const saved = handoff(CLAUDE_SOURCE, 'checkpoint', 'ttl', '1', 'changed', 'cleanup', '--');

  assert.deepEqual([saved.status, saved.stderr],
    [2, 'Memento handoff failed. Give a named check after --\n']);
  assert.deepEqual(listWork(store), []);
});

test('a Codex checkpoint\'s check reaches a Claude claim, which needs no retest', (t) => {
  const { lab, env, handoff } = scenario(t);

  codexTask(lab, env, 0);
  const claimed = handoff('claude-next', 'claim', 'codex', CODEX_SOURCE, 'ttl');

  assert.equal(claimed.status, 0, claimed.stderr);
  assert.match(claimed.stdout, /"retest":false/);
});
