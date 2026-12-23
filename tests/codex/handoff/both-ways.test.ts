import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { spawnWithInput } from '../../../hooks/shared/spawn/spawn-with-input.ts';
import { SOURCE } from '../../../hooks/codex/package/resolve-plugins.ts';
import { remember } from '../../../hooks/codex/memento/remember.ts';
import type { Hook } from '../../../hooks/codex/session/read-hook.ts';
import { handleEvent } from '../../../hooks/codex/session/run-hook.ts';
import { type Current, continueWork } from '../../../hooks/shared/handoff/continue-work.ts';
import { AMBIGUOUS_TASK } from '../../../hooks/shared/handoff/describe-session.ts';
import { searchSessions } from '../../../hooks/shared/handoff/search-sessions.ts';
import { projectIdentity } from '../../../hooks/shared/history/project-identity.ts';
import { treeStamp } from '../../../hooks/shared/history/tree-stamp.ts';
import { listWork, type Work } from '../../../hooks/shared/history/work-record.ts';
import {
  getHarnessDirectory, getSessionPath,
} from '../../../hooks/shared/sessions/get-session-path.ts';
import { codexRuntime, machineStore } from '../../../hooks/shared/store/layout/machine-store.ts';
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
  const claude = (session: string, prompt: string) => spawnWithInput(process.execPath,
    [join(SOURCE, 'hooks/claude/memento/remember/main.ts')], {
      cwd, env, encoding: 'utf8', timeout: 10000,
      input: JSON.stringify({ session_id: session, prompt }),
    }).stdout;

  const say = (session: string, prompt: string) => codex({ lab, env }, session, prompt);

  return { lab, env, store, handoff, claude, say, work: () => onlyWork(store) };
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

// A checkpoint of a Codex thread at a prompt line, released when asked, and
// the id of its work.
function codexCheckpoint(
  owner: Current,
  point: { readonly task: string; readonly line: number; readonly next: string },
  isReleased: boolean,
): string {
  const saved: unknown = JSON.parse(continueWork(owner,
    ['checkpoint', point.task, String(point.line), 'changed', point.next]));

  assert.ok(typeof saved === 'object' && saved !== null && 'id' in saved
    && typeof saved.id === 'string');

  if (isReleased) {
    continueWork(owner, ['release', saved.id, '1']);
  }

  return saved.id;
}

// A typed prompt to the memento hook of a Codex thread, and its context.
function codex(
  { lab, env }: { readonly lab: Lab; readonly env: NodeJS.ProcessEnv },
  session: string,
  prompt: string,
): string {
  const hook: Hook = {
    runtime: codexRuntime(env, session), home: String(env.HOME), env, root: lab.root,
    version: '1', session, plugin: 'memento', dependencies: [], initial: lab.cwd,
    event: 'SessionStart', input: {},
  };
  const send = (event: string, input: Hook['input']) => handleEvent(
    { ...hook, event, input: { cwd: lab.cwd, turn_id: TIME, ...input } },
    (current) => remember(current, TIME),
  );

  send('SessionStart', {});

  return JSON.stringify(send('UserPromptSubmit', { prompt }) ?? {});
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

test('Claude and Codex both act on a resume prompt naming claude or a session id', (t) => {
  const { handoff, claude, work, say } = scenario(t);

  claude(CLAUDE_SOURCE, 'Önbellek süresi 10 olsun');
  handoff(CLAUDE_SOURCE, 'checkpoint', 'ttl', '1', 'cache changed', 'cleanup');
  handoff(CLAUDE_SOURCE, 'release', work().id, '1');

  const named = claude('claude-next', `Continue Claude session ${ CLAUDE_SOURCE }`);
  const bare = claude('claude-other', `Continue ${ CLAUDE_SOURCE }`);

  assert.match(named, /Handoff to claude/);
  assert.match(named, /cleanup/);
  assert.match(named, /claim claude SESSION/);
  assert.match(bare, /cleanup/);
  assert.match(bare, /claim FROM SESSION/);
  assert.match(say('thread', `Continue Claude session ${ CLAUDE_SOURCE }`),
    /Handoff to codex.*cleanup/);
  assert.match(say('thread', `Continue ${ CLAUDE_SOURCE }`), /cleanup/);
});

test('"continue using codex" and "aktarım" start no handoff in either client', (t) => {
  const { lab, env, claude, say } = scenario(t);

  codexTask(lab, env, 0);

  for (const prompt of ['continue using codex', "Codex'teki veri aktarımını açıkla",
    "Codex'le devam edelim", 'Codex aktarımı nasıl çalışıyor, devamında ne var?']) {
    assert.equal(claude('claude-next', prompt), '', prompt);
    assert.doesNotMatch(say('thread', prompt), /Handoff|No Yapus match/, prompt);
  }

  assert.match(claude('claude-next', "Codex'e devret"), /checkpoint TASK PROMPT_LINE/);
  assert.match(claude('claude-next', 'Bu işi codex\'e aktaralım'), /checkpoint TASK PROMPT_LINE/);
});

test('"codex oturumundan devam edelim" finds the released task in either client', (t) => {
  const { lab, env, claude, say } = scenario(t);

  codexTask(lab, env, 0);
  const fromClaude = claude('claude-next', 'codex oturumundan devam edelim');
  const fromCodex = say('thread', 'codex oturumundan devam edelim');

  assert.match(fromClaude, /Found by its source alone/);
  assert.match(fromClaude, /cleanup/);
  assert.match(fromClaude, /claim codex SESSION/);
  assert.match(fromCodex, /Found by its source alone/);
  assert.match(fromCodex, /cleanup/);
});

test('a request naming only its source lists each task that source released', (t) => {
  const { lab, env, claude } = scenario(t);
  const other = { client: 'codex', session: 'codex-other', cwd: lab.cwd, env } as const;

  codexTask(lab, env, 0);
  writeCodexLog(lab, 'codex-other', 'Rapor biçimi');
  continueWork(other, ['checkpoint', 'report', '1', 'format changed', 'docs']);
  const opened = listWork({
    base: machineStore(String(env.HOME)), project: projectIdentity(lab.cwd, env).id,
  }).find((work) => work.point.task === 'report');

  assert.ok(opened !== undefined);
  continueWork(other, ['release', opened.id, '1']);
  // The hook's JSON escapes the quotes of the choices it holds.
  const choices = claude('claude-next', 'codex oturumundan devam edelim');

  assert.match(choices, /Ask which source and task/);
  assert.match(choices, /\\"task\\":\\"ttl\\"/);
  assert.match(choices, /\\"task\\":\\"report\\"/);
});

test('a request naming only its source shows no released task whose log is gone', (t) => {
  const { lab, env, claude } = scenario(t);
  const other = { client: 'codex', session: 'codex-other', cwd: lab.cwd, env } as const;

  codexTask(lab, env, 0);
  writeCodexLog(lab, 'codex-other', 'Rapor biçimi');
  continueWork(other, ['checkpoint', 'report', '1', 'format changed', 'docs']);
  const opened = listWork({
    base: machineStore(String(env.HOME)), project: projectIdentity(lab.cwd, env).id,
  }).find((work) => work.point.task === 'report');

  assert.ok(opened !== undefined);
  continueWork(other, ['release', opened.id, '1']);
  rmSync(getSessionPath(getHarnessDirectory(lab.cwd, 'codex'), 'codex-other', TIME));
  const reply = claude('claude-next', 'codex oturumundan devam edelim');

  assert.match(reply, /Found by its source alone/);
  assert.match(reply, /cleanup/);
  assert.doesNotMatch(reply, /Ask which|report/);
});

test('a task whose name two works of its session share is left out, the others listed', (t) => {
  const { lab, env, claude, say, handoff } = scenario(t);
  const twice = { client: 'codex', session: CODEX_SOURCE, cwd: lab.cwd, env } as const;
  const other = { ...twice, session: 'codex-other' };
  const search = ['search', 'codex', 'zzzz'];

  writeCodexLog(lab, CODEX_SOURCE, 'Önbellek süresi 10', 'Önbellek süresi 20');
  codexCheckpoint(twice, { task: 'ttl', line: 1, next: 'cleanup' }, true);
  codexCheckpoint(twice, { task: 'ttl', line: 2, next: 'cleanup' }, true);
  writeCodexLog(lab, 'codex-other', 'Rapor biçimi');
  codexCheckpoint(other, { task: 'report', line: 1, next: 'docs' }, true);
  const replies = [
    claude('claude-next', 'codex oturumundan devam edelim'),
    say('thread', 'codex oturumundan devam edelim'),
    continueWork({ client: 'codex', session: 'thread', cwd: lab.cwd, env }, search),
    handoff('claude-next', ...search).stdout,
  ];

  assert.equal(replies.length, 4);
  replies.forEach((reply) => {
    assert.match(reply, /Found by its source alone/);
    assert.match(reply, /docs/);
    assert.doesNotMatch(reply, /cleanup|Ask which/);
  });
});

test('the search refuses a task two works of its session share with the words the list skips',
  (t) => {
    const { lab, env } = scenario(t);
    const twice = { client: 'codex', session: CODEX_SOURCE, cwd: lab.cwd, env } as const;
    const query = { client: 'codex', id: CODEX_SOURCE, task: 'ttl' } as const;

    writeCodexLog(lab, CODEX_SOURCE, 'Önbellek süresi 10', 'Önbellek süresi 20');
    codexCheckpoint(twice, { task: 'ttl', line: 1, next: 'cleanup' }, true);
    codexCheckpoint(twice, { task: 'ttl', line: 2, next: 'cleanup' }, true);

    assert.throws(() => searchSessions(lab.cwd, query, env),
      (error) => error instanceof Error && error.message.startsWith(AMBIGUOUS_TASK));
  });

test('a released task of a session linked to more than five works is still found', (t) => {
  const { lab, env, claude } = scenario(t);
  const owner = { client: 'codex', session: 'codex-many', cwd: lab.cwd, env } as const;
  const lines = [1, 2, 3, 4, 5, 6];

  writeCodexLog(lab, 'codex-many', ...lines.map((line) => `prompt ${ String(line) }`));
  // The released work is the oldest prompt's, which a search by session alone cuts.
  lines.forEach((line) => {
    codexCheckpoint(owner, { task: `t${ String(line) }`, line, next: `next-${ String(line) }` },
      line === 1);
  });
  const reply = claude('claude-next', 'codex oturumundan devam edelim');

  assert.match(reply, /Found by its source alone/);
  assert.match(reply, /next-1/);
  assert.doesNotMatch(reply, /Ask which/);
});
