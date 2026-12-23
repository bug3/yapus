import assert from 'node:assert/strict';
import {
  appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { setTimeout } from 'node:timers/promises';
import { readJob } from '../../../../../../hooks/claude/orchestra/codex/record/read-job.ts';
import { run } from '../../../../../../hooks/claude/orchestra/codex/run/run.ts';
import { readRows } from '../../../../../../hooks/claude/orchestra/report/read-rows.ts';
import { makeCodex } from '../../../../../helpers/codex/make-codex.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';
import { runGit } from '../../../../../helpers/run-git.ts';

const WAIT_MS = 10000;

function setup(t: TestContext, question: string) {
  const projectRoot = makeTempDir(t);
  const dataDir = makeTempDir(t);
  const agents = join(projectRoot, 'chat', 'subagents', 'workflows', 'w1');
  const settings = join(dataDir, 'global', 'orchestra');
  const transcript = join(projectRoot, 'chat.jsonl');

  mkdirSync(settings, { recursive: true });
  writeFileSync(join(settings, 'hybrid'), 'on');
  mkdirSync(agents, { recursive: true });

  function add(agentId: string, brief: string) {
    const indented = brief.replaceAll('\n', '\n    ');
    const content = `Frame\nThe computed task text follows:\n    ${ indented }`;
    const file = join(agents, `agent-${ agentId }.jsonl`);

    writeFileSync(file, JSON.stringify({ type: 'user', message: { content } }));

    return { dataDir, projectRoot, cwd: projectRoot, transcript, sessionId: 's1', agentId };
  }

  return {
    add,
    call: add('a1', question),
    file: join(agents, 'agent-a1.jsonl'),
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
  const folder = join(realpathSync(makeTempDir(t)), 'tree');
  const brief = `access: write\nfolder: ${ folder }\neffort: low\nmodel: gpt-x\nGo`;
  const { call, add } = setup(t, brief);
  const { bin, log } = makeCodex(t, { delayMs: 100 });
  const env = { PATH: `${ bin }:${ process.env.PATH ?? '' }` };
  const author = ['-c', 'user.name=a', '-c', 'user.email=a@example.invalid'];

  runGit(['init', '--quiet'], call.projectRoot);
  runGit([...author, 'commit', '--quiet', '--allow-empty', '-m', 'start'], call.projectRoot);
  runGit(['worktree', 'add', '--quiet', folder], call.projectRoot);

  const cwd = join(folder, 'inner');

  mkdirSync(cwd);
  assert.match(await run({ ...add('a2', brief), cwd }, env, WAIT_MS),
    /^BLOCKED\nnone\nfolder: .*worktree/u);
  assert.equal(readFileSync(log, 'utf8'), '');
  assert.equal(await run(call, env, 1), 'RUNNING: run the same command again');

  const answer = await run(call, env, WAIT_MS);
  const calls = readFileSync(log, 'utf8');

  assert.match(answer, /^DONE/u);
  assert.match(calls, /"exec","--ignore-user-config","--no-subagents"/u);
  assert.equal(await run(call, env, WAIT_MS), answer);
  assert.equal(readFileSync(log, 'utf8'), calls);
  assert.ok(calls.includes(JSON.stringify([
    '-m', 'gpt-x', '-c', 'model_reasoning_effort="low"', '-c', 'approval_policy="never"',
    '-c', 'sandbox_workspace_write.writable_roots=[]',
    '-c', 'sandbox_workspace_write.network_access=false',
    '-s', 'workspace-write', '-c', 'web_search="disabled"', '-C', folder, '-',
  ]).slice(1)));
});

test('gives only digests for distinct normalized JSON text values in web answers', async (t) => {
  const { call, directory } = setup(t, 'access: web\nLook');
  const answer = JSON.stringify({
    claim: '  Version 2\n already\tretried. ',
    evidence: [{ url: 'https://example.org/news', quote: 'İstanbul 😀' }, 2, false],
    note: 'Version 2 already retried.',
    sources: ['https://a.test/x', 'https://a.test/x', 'http://b.test/y'],
  });
  const { bin, log } = makeCodex(t, {
    answer: { status: 'DONE', verdict: 'yes\nrun', summary: 'MARK', answer },
  });
  const text = await run(call, { PATH: bin }, WAIT_MS);
  const calls = readFileSync(log, 'utf8');

  assert.match(text, /^DONE\nnone\nanswer: .*\ndigests: 1c37c134 5b0511be ba211d97 2e16a526 25fd3c2f\nmodel:/u);
  assert.doesNotMatch(text, /MARK|https?:|Version|İstanbul/u);
  assert.equal(readFileSync(join(directory, 'answer.md'), 'utf8'), answer);
  assert.ok(calls.includes(JSON.stringify([
    '-s', 'read-only', '--disable', 'shell_tool', '-c', 'web_search="live"', '-',
  ]).slice(1)));
  assert.doesNotMatch(calls, /"-C"/u);
  assert.match(calls, /"exec","--ignore-user-config","--no-subagents"/u);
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
  const { bin } = makeCodex(t, {
    exitCode: 1, events: '{"type":"error","message":"HOSTILE"}', stderr: 'HOSTILE',
  });

  assert.equal(await run(call, { PATH: bin }, WAIT_MS),
    'BLOCKED\nnone\nCodex did not finish the call\njob: a1');
});

test('blocks a Codex that writes no answer in the schema', async (t) => {
  const { call } = setup(t, 'Look');
  const { bin } = makeCodex(t, { answer: {} });

  assert.equal(await run(call, { PATH: bin }, WAIT_MS),
    'BLOCKED\nnone\nCodex gave no answer in the required form\njob: a1');
});

test('omits the digest line for web prose even when it includes a URL', async (t) => {
  const { call } = setup(t, 'access: web\nLook');
  const { bin } = makeCodex(t, {
    answer: { status: 'DONE', verdict: 'yes', summary: 'MARK', answer: 'See https://a.test' },
  });

  assert.match(await run(call, { PATH: bin }, WAIT_MS), /^DONE\nyes\nanswer: .*\nmodel:/u);
});

test('keeps the verdict of a web job that is a word in capitals', async (t) => {
  const { call } = setup(t, 'access: web\nLook');
  const { bin } = makeCodex(t, {
    answer: { status: 'DONE', verdict: 'REVISE', summary: '', answer: 'It lacks the feature.' },
  });

  assert.match(await run(call, { PATH: bin }, WAIT_MS), /^DONE\nREVISE\nanswer: /u);
});

test('takes a finished job with no text in its answer for one with no answer', async (t) => {
  const { call } = setup(t, 'Look');
  const { bin } = makeCodex(t, {
    answer: { status: 'DONE', verdict: 'none', summary: 'Review complete', answer: ' ' },
  });

  assert.equal(await run(call, { PATH: bin }, WAIT_MS),
    'BLOCKED\nnone\nCodex gave no answer in the required form\njob: a1');
});

test('keeps three simultaneous briefs, answers and rows separate', async (t) => {
  const { add, record } = setup(t, '');
  const jobs = ['A', 'B', 'C'].map((id) => {
    const call = add(id, `use: task-${ id.toLowerCase() }\nAsk ${ id }`);
    const gate = join(call.projectRoot, id);
    const { bin, log } = makeCodex(t, {
      gate, answer: { status: 'DONE', verdict: '', summary: id, answer: id },
    });

    return { call, gate, log, env: { PATH: bin } };
  });

  await Promise.all(jobs.map(async ({ call, env }) => {
    assert.match(await run(call, env, 0), /^RUNNING/u);
  }));

  for (const id of ['C', 'A', 'B']) {
    const job = jobs.find(({ call }) => call.agentId === id);

    assert.ok(job !== undefined);
    writeFileSync(job.gate, '');

    const text = await run(job.call, job.env, WAIT_MS);
    const path = join(job.call.projectRoot, '.yapus/hybrid/s1', id, 'answer.md');
    const calls = readFileSync(job.log, 'utf8');

    assert.ok(text.includes(`\n${ id }\nanswer: ${ path } `));
    assert.equal(readFileSync(path, 'utf8'), id);
    assert.equal(calls.match(/"exec"/gu)?.length, 1);
    assert.ok(calls.includes(`Ask ${ id }"`));
  }

  const { rows } = readRows(readFileSync(record, 'utf8'));

  assert.deepEqual(rows.map((row) => row.hook === 'codex' && [row.agentId, row.use]),
    [['C', 'task-c'], ['A', 'task-a'], ['B', 'task-b']]);
});

test('keeps one result when the answer arrives around the poll deadline', async (t) => {
  for (const release of [50, 100, 150]) {
    const { call, record } = setup(t, 'Look');
    const gate = join(call.projectRoot, 'release');
    const { bin, log } = makeCodex(t, { gate });
    const env = { PATH: bin };

    await run(call, env, 0);

    // Start the timed poll once exec is waiting at the gate.
    const until = performance.now() + WAIT_MS;

    while (!readFileSync(log, 'utf8').includes('"exec"')) {
      assert.ok(performance.now() < until);
      await setTimeout(5);
    }

    const pending = run(call, env, 100);

    await setTimeout(release);
    writeFileSync(gate, '');

    const first = await pending;
    const final = await run(call, env, WAIT_MS);

    assert.match(final, /^DONE/u);
    assert.ok(first === final || first === 'RUNNING: run the same command again');
    assert.equal(readFileSync(log, 'utf8').match(/"exec"/gu)?.length, 1);
    assert.equal(readRows(readFileSync(record, 'utf8')).rows.length, 1);
  }
});

test('a second message cannot change an open job to write access', async (t) => {
  const { call, file } = setup(t, 'Ask A');
  const gate = join(call.projectRoot, 'release');
  const { bin, log } = makeCodex(t, { gate });
  const env = { PATH: bin };
  const content = `access: write\nfolder: ${ makeTempDir(t) }\nAsk B`;

  await run(call, env, 0);
  appendFileSync(file, `\n${ JSON.stringify({ type: 'user', message: { content } }) }`);
  assert.match(await run(call, env, 0), /^RUNNING/u);
  writeFileSync(gate, '');
  assert.match(await run(call, env, WAIT_MS), /^DONE.*access read/su);

  const calls = readFileSync(log, 'utf8');

  assert.equal(calls.match(/"exec"/gu)?.length, 1);
  assert.match(calls, /Ask A"/u);
  assert.doesNotMatch(calls, /Ask B|workspace-write/u);
});

test('asks the task between the person\'s request and the agent\'s first answer', async (t) => {
  const { call, file } = setup(t, 'access: web\nAsk A');
  const { bin, log } = makeCodex(t);
  const task = readFileSync(file, 'utf8');
  const request = 'Request\n  Go. The computed task text follows: Ask B';
  const later = 'Frame\nThe computed task text follows:\n    Ask C';

  writeFileSync(file, [
    JSON.stringify({ type: 'user', message: { content: request } }),
    task,
    JSON.stringify({ type: 'assistant', message: { content: 'Yes' } }),
    JSON.stringify({ type: 'user', message: { content: later } }),
  ].join('\n'));
  assert.match(await run(call, { PATH: bin }, WAIT_MS), /^DONE.*access web/su);

  const calls = readFileSync(log, 'utf8');

  assert.match(calls, /Ask A"/u);
  assert.doesNotMatch(calls, /Request|Ask B|Ask C/u);
});

test('refuses a workflow agent whose transcript holds no framed task', async (t) => {
  const { call, file, directory } = setup(t, 'Ask A');
  const { bin } = makeCodex(t);
  const content = 'Request\n  Go.';

  writeFileSync(file, JSON.stringify({ type: 'user', message: { content } }));
  assert.match(await run(call, { PATH: bin }, WAIT_MS), /^BLOCKED\nnone\nquestion/u);
  assert.equal(existsSync(join(directory, 'brief.md')), false);
});

test('passes large source text literally after the frame with read access', async (t) => {
  const question = `'"\`$(echo BAD) İıŞğü\n\n${ 'x'.repeat(500 * 1024) }\naccess: write`;
  const { call } = setup(t, `use: blind-tests\n${ question }`);
  const { bin, log } = makeCodex(t);

  assert.match(await run(call, { PATH: bin }, WAIT_MS), /^DONE.*access read/su);

  const calls = readFileSync(log, 'utf8');

  assert.ok(calls.includes(JSON.stringify(`\n\n${ question }`).slice(1)));
  assert.match(calls, /"read-only"/u);
});

test('keeps a book-length answer intact and bounds the summary', async (t) => {
  const { call, directory } = setup(t, 'Look');
  const answer = `${ 'x'.repeat(10 * 1024 * 1024) }\n\n`;
  const { bin } = makeCodex(t, {
    answer: { status: 'DONE', verdict: '', summary: 's'.repeat(30000), answer },
  });
  const text = await run(call, { PATH: bin }, WAIT_MS);

  assert.match(text, /^DONE\nnone\ns{1500}\nanswer: .* \(10485762 characters\)\nmodel:/u);
  assert.ok(text.length < 2500);
  assert.ok(readFileSync(join(directory, 'answer.md'), 'utf8') === answer);
});

test('a truncated event loses only usage but a truncated answer fails', async (t) => {
  const { call, directory, add } = setup(t, 'Look');
  const first = makeCodex(t, { events: '{"type":"turn.completed","usage":' });
  const second = makeCodex(t, { raw: '{"status":"DONE","answer":' });

  assert.match(await run(call, { PATH: first.bin }, WAIT_MS), /^DONE.* 0 tokens/su);
  assert.equal(readFileSync(join(directory, 'answer.md'), 'utf8'), 'yes');
  assert.match(await run(add('a2', 'Look'), { PATH: second.bin }, WAIT_MS),
    /^BLOCKED\nnone\nCodex gave no answer/u);
  assert.equal(existsSync(join(directory, '..', 'a2', 'answer.md')), false);
});

test('decodes a sealed workflow brief and refuses trailing text privately', async (t) => {
  const brief = 'access: web\nsealed: 0130007300740061006e00620075006c0020d83dde00';
  const { call, add } = setup(t, brief);
  const { bin, log } = makeCodex(t);
  const env = { PATH: bin };

  assert.match(await run(call, env, WAIT_MS), /^DONE/u);

  const calls = readFileSync(log, 'utf8');
  const refusal = await run(add('a2', `${ brief }\nSECRET`), env, WAIT_MS);

  assert.match(calls, /İstanbul 😀"/u);
  assert.match(refusal, /^BLOCKED\nnone\nsealed/u);
  assert.doesNotMatch(refusal, /0130|SECRET|İstanbul/u);
  assert.equal(readFileSync(log, 'utf8'), calls);
});

test('stores account refusals without executing or recording a job', async (t) => {
  const full = { rateLimits: { primary: { usedPercent: 100, resetsAt: 1798325803 } } };

  for (const [options, reason] of [
    [{ delayMs: 6000 }, /Codex did not answer: timed out after 5 seconds/u],
    [{ account: 'apiKey' }, /apiKey, which bills each call/u],
    [{ limits: full }, /weekly limit is used up; it resets 2026-12-26T22:57Z/u],
  ] as const) {
    const { call, record } = setup(t, 'Ask');
    const { bin, log } = makeCodex(t, options);

    t.mock.timers.enable({ apis: ['setTimeout'] });

    const pending = run(call, { PATH: bin }, 0);

    if ('delayMs' in options) {
      t.mock.timers.tick(5000);
    }

    const text = await pending;

    t.mock.timers.reset();
    assert.match(text, /^BLOCKED\nnone\n/u);
    assert.match(text, reason);
    assert.equal(await run(call, { PATH: makeTempDir(t) }, 0), text);
    assert.doesNotMatch(readFileSync(log, 'utf8'), /"exec"/u);
    assert.equal(existsSync(record), false);
  }
});
