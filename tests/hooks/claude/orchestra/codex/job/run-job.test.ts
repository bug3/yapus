import assert from 'node:assert/strict';
import { readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { setTimeout } from 'node:timers/promises';
import { runJob } from '../../../../../../hooks/claude/orchestra/codex/job/run-job.ts';
import type { Job } from '../../../../../../hooks/claude/orchestra/codex/record/finish-job.ts';
import { readRecord } from '../../../../../../hooks/shared/files/read-record.ts';
import { makeCodex } from '../../../../../helpers/codex/make-codex.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';

test('stops Codex and its child after watching without a poll', async (t) => {
  const job = prepare(t, 'read');
  const { directory } = job;
  const bin = makeTempDir(t);

  writeFileSync(join(bin, 'codex'), `#!${ process.execPath }
const child = require('node:child_process').spawn(process.execPath, [
  '-e', 'setTimeout(() => {}, 15000)',
]);
require('node:fs').writeFileSync('group', process.pid + ' ' + child.pid);
`, { mode: 0o700 });
  await runJob(job, { PATH: bin }, 800);

  const [pid, child] = readFileSync(join(directory, 'group'), 'utf8').split(' ');
  const result = readFileSync(join(directory, 'result.json'), 'utf8');

  assert.match(result, /"kind":"stopped"/u);
  assert.match(result, /stopped, no call asked for it in 5 minutes/u);
  await setTimeout(100);
  assert.throws(() => process.kill(Number(pid), 0), { code: 'ESRCH' });
  assert.throws(() => process.kill(Number(child), 0), { code: 'ESRCH' });
});

function prepare(t: TestContext, access: Job['access']): Job {
  const directory = makeTempDir(t);

  writeFileSync(join(directory, 'brief.md'), 'Look');
  writeFileSync(join(directory, 'poll'), '');

  return {
    directory, dataDir: makeTempDir(t), folder: directory, startedAt: Date.now(),
    model: 'gpt-x', effort: 'high', access, use: 'other',
  };
}

test('sleep adds no missed polls and a changed poll restarts the count', async (t) => {
  const job = prepare(t, 'read');
  const { bin } = makeCodex(t);

  t.mock.timers.enable({ apis: ['setInterval'] });

  const pending = runJob(job, { PATH: bin }, 3000);

  // Advance the wall clock independently of the ticks the job observes.
  t.mock.method(Date, 'now', () => job.startedAt + 6 * 60000);
  t.mock.timers.tick(2000);
  utimesSync(join(job.directory, 'poll'), new Date(Date.now()), new Date(Date.now()));
  t.mock.timers.tick(2000);
  await pending;
  assert.match(readFileSync(join(job.directory, 'result.json'), 'utf8'), /"kind":"answered"/u);
});

test('names the web job limit when it expires before the poll limit', async (t) => {
  const job = prepare(t, 'web');
  const { bin } = makeCodex(t);

  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: job.startedAt + 10 * 60000 });

  const pending = runJob(job, { PATH: bin });

  t.mock.timers.tick(1000);
  await pending;
  assert.match(readFileSync(join(job.directory, 'result.json'), 'utf8'),
    /stopped after 10 minutes/u);
});

test('adds only the printable first line of the last error for read and write', async (t) => {
  const message = `fail\t${ 'x'.repeat(400) }`;
  const error = JSON.stringify({ type: 'error', message: 'retry\nPRIVATE' });
  const failed = JSON.stringify({ type: 'turn.failed', error: { message } });

  for (const [access, events, expected] of [
    ['read', [failed, error], 'retry'],
    ['write', [error, failed], `fail<U+0009>${ 'x'.repeat(288) }`],
  ] as const) {
    const job = prepare(t, access);
    const { bin } = makeCodex(t, { events: events.join('\n'), exitCode: 1 });

    await runJob(job, { PATH: bin });

    const { text } = readRecord(join(job.directory, 'result.json'));

    const edits = access === 'write' ? `; its edits so far are in ${ job.folder }` : '';

    assert.equal(text, `BLOCKED\nnone\nCodex did not finish the call: ${ expected }${ edits }\n`
      + `job: ${ basename(job.directory) }`);
  }
});

test('says where the edits are when a writing Codex ends without a readable answer', async (t) => {
  const job = prepare(t, 'write');
  const { bin } = makeCodex(t, { raw: '{"status":"DONE"' });

  await runJob(job, { PATH: bin });

  assert.equal(readRecord(join(job.directory, 'result.json')).text,
    'BLOCKED\nnone\nCodex gave no answer in the required form; its edits so far are in '
    + `${ job.folder }\njob: ${ basename(job.directory) }`);
});

test('keeps the summary of a writing Codex that leaves its answer blank', async (t) => {
  const job = prepare(t, 'write');
  const { bin } = makeCodex(t, {
    answer: { status: 'DONE', verdict: 'none', summary: 'Repaired a.ts', answer: '' },
  });

  await runJob(job, { PATH: bin });

  const { kind, text } = readRecord(join(job.directory, 'result.json'));

  assert.equal(kind, 'answered');
  assert.match(String(text), /^DONE\nnone\nRepaired a\.ts\nanswer: /u);
});

test('gives the answer back when the agent record cannot be written', async (t) => {
  const job = prepare(t, 'read');
  const dataDir = join(job.directory, 'brief.md');
  const { bin } = makeCodex(t);

  await assert.rejects(runJob({ ...job, dataDir }, { PATH: bin }), { code: 'ENOTDIR' });
  assert.equal(readRecord(join(job.directory, 'result.json')).kind, 'answered');
});

test('stores a summary cut inside an emoji as the text it prints', async (t) => {
  const job = prepare(t, 'read');
  const summary = `${ 's'.repeat(1499) }🚀`;
  const { bin } = makeCodex(t, {
    answer: { status: 'DONE', verdict: 'none', summary, answer: 'yes' },
  });

  await runJob(job, { PATH: bin });

  const { text } = readRecord(join(job.directory, 'result.json'));

  assert.ok(typeof text === 'string' && text.isWellFormed());
});
