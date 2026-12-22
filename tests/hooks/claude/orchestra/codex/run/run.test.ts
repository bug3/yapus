import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { readJob } from '../../../../../../hooks/claude/orchestra/codex/record/read-job.ts';
import { run } from '../../../../../../hooks/claude/orchestra/codex/run/run.ts';
import { readRows } from '../../../../../../hooks/claude/orchestra/report/read-rows.ts';
import { makeCodex } from '../../../../../helpers/codex/make-codex.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';

const WAIT_MS = 10000;

function setup(t: TestContext, question: string) {
  const projectRoot = makeTempDir(t);
  const dataDir = makeTempDir(t);
  const agents = join(projectRoot, 'chat', 'subagents', 'workflows', 'w1');
  const settings = join(dataDir, 'global', 'orchestra');
  const transcript = join(projectRoot, 'chat.jsonl');
  const indented = question.replaceAll('\n', '\n    ');
  const content = `Frame\nThe computed task text follows:\n    ${ indented }`;
  const call = { dataDir, projectRoot, transcript, sessionId: 's1', agentId: 'a1' };

  mkdirSync(settings, { recursive: true });
  writeFileSync(join(settings, 'hybrid'), 'on');
  mkdirSync(agents, { recursive: true });
  writeFileSync(join(agents, 'agent-a1.jsonl'), JSON.stringify({
    type: 'user', message: { content },
  }));

  return {
    call,
    directory: join(projectRoot, '.yapus', 'hybrid', 's1', 'a1'),
    record: join(settings, 'agents.jsonl'),
  };
}

test('starts one job from two calls and records one row the report reads', async (t) => {
  const { call, record } = setup(t, 'use: blind-design\nRead\n  this');
  const { bin, log } = makeCodex(t);
  const env = { PATH: bin };
  const [first, second] = await Promise.all([run(call, env, WAIT_MS), run(call, env, WAIT_MS)]);
  const calls = readFileSync(log, 'utf8');
  const { rows, skipped } = readRows(readFileSync(record, 'utf8'));
  const [row] = rows;

  assert.equal(first, second);
  assert.match(first, /model: gpt-6\.3-astra, effort high, access read, \d+ s, 41203 tokens\njob: a1/u);
  assert.equal(calls.match(/"exec"/gu)?.length, 1);
  assert.match(calls, /\\n\\nRead\\n {2}this"/u);
  assert.doesNotMatch(calls, /Frame|computed task/u);
  assert.deepEqual([skipped, rows.length], [0, 1]);
  assert.ok(row?.hook === 'codex');
  assert.ok(row.durationMs >= 0);
  assert.deepEqual(row, {
    hook: 'codex', time: row.time, sessionId: 's1', subject: 'orchestra:codex', agentId: 'a1',
    use: 'blind-design', access: 'read', effort: 'high', model: 'gpt-6.3-astra',
    status: 'answered', tokens: 41203, durationMs: row.durationMs,
  });
});

test('prints RUNNING at a short wait, then prints the stored result again', async (t) => {
  const folder = makeTempDir(t);
  const { call } = setup(t, `access: write\nfolder: ${ folder }\neffort: low\nmodel: gpt-x\nGo`);
  const { bin, log } = makeCodex(t, { delayMs: 100 });
  const env = { PATH: bin };

  assert.equal(await run(call, env, 1), 'RUNNING: run the same command again');

  const answer = await run(call, env, WAIT_MS);
  const calls = readFileSync(log, 'utf8');

  assert.match(answer, /^DONE/u);
  assert.equal(await run(call, env, WAIT_MS), answer);
  assert.equal(readFileSync(log, 'utf8'), calls);
  assert.ok(calls.includes(JSON.stringify([
    '-m', 'gpt-x', '-c', 'model_reasoning_effort="low"', '-c', 'approval_policy="never"',
    '-s', 'workspace-write', '-c', 'web_search="disabled"', '-C', folder, '-',
  ]).slice(1)));
});

test('keeps web text in the answer and gives one digest per distinct URL', async (t) => {
  const { call, directory } = setup(t, 'access: web\nLook');
  const answer = 'MARK https://example.org/x?y=1"MARK http://a.test/ö😀\\MARK '
    + 'https://example.org/x?y=1<MARK>';
  const { bin, log } = makeCodex(t, {
    answer: { status: 'DONE', verdict: 'MARK', summary: 'MARK', answer },
  });
  const text = await run(call, { PATH: bin }, WAIT_MS);
  const calls = readFileSync(log, 'utf8');

  assert.match(text, /^DONE\nnone\nanswer: .*\nlinks: 97ce3fe9 da28aba8\nmodel:/u);
  assert.doesNotMatch(text, /MARK|https?:/u);
  assert.equal(readFileSync(join(directory, 'answer.md'), 'utf8'), answer);
  assert.ok(calls.includes(JSON.stringify([
    '-s', 'read-only', '--disable', 'shell_tool', '-c', 'web_search="live"', '-',
  ]).slice(1)));
  assert.doesNotMatch(calls, /"-C"/u);
});

test('marks a dead job without a result failed', async (t) => {
  const { call, directory } = setup(t, 'Read');
  const { bin } = makeCodex(t);

  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, 'pid'), '2147483647');
  writeFileSync(join(directory, 'job.json'), JSON.stringify({
    use: 'other', model: 'gpt-x', effort: 'high', access: 'read', folder: call.projectRoot,
    startedAt: new Date().toISOString(), question: 'Read',
  }));

  const text = await run(call, { PATH: bin }, WAIT_MS);
  const job = readJob(call.projectRoot, 's1', 'a1');

  assert.match(text, /^BLOCKED\nnone\n.*without a result\njob: a1$/u);
  assert.ok(job.kind === 'ended' && job.result.kind === 'failed');
});

test('blocks a Codex that exits 1', async (t) => {
  const { call } = setup(t, 'access: web\nLook');
  const { bin } = makeCodex(t, { exitCode: 1 });

  assert.equal(await run(call, { PATH: bin }, WAIT_MS),
    'BLOCKED\nnone\nCodex did not finish the call\njob: a1');
});

test('blocks a Codex that writes no answer in the schema', async (t) => {
  const { call } = setup(t, 'Look');
  const { bin } = makeCodex(t, { answer: {} });

  assert.equal(await run(call, { PATH: bin }, WAIT_MS),
    'BLOCKED\nnone\nCodex gave no answer in the required form\njob: a1');
});
