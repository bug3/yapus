import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { setOption } from '../../../hooks/codex/orchestra/commands/set-option.ts';
import { currentSlot } from '../../../hooks/codex/orchestra/jobs/current-slot.ts';
import { dispatch } from '../../../hooks/codex/orchestra/jobs/dispatch.ts';
import { reserve, settle, snapshot } from '../../../hooks/codex/orchestra/jobs/ledger.ts';
import { SOURCE } from '../../../hooks/codex/package/resolve-plugins.ts';
import { writeRecord } from '../../../hooks/shared/files/write-record.ts';
import { continueWork } from '../../../hooks/shared/handoff/continue-work.ts';
import { projectIdentity } from '../../../hooks/shared/history/project-identity.ts';
import { listWork, workRecord } from '../../../hooks/shared/history/work-record.ts';
import {
  getHarnessDirectory, getSessionPath,
} from '../../../hooks/shared/sessions/get-session-path.ts';
import {
  codexRuntime, codexStateRoot, machineStore,
} from '../../../hooks/shared/store/layout/machine-store.ts';
import { makeLab } from '../fixtures/make-lab.ts';

const TIME = '2026-12-20T10:00:00Z';
const SESSION = 'second';
const START = { role: 'reader', tree: 'tree', capacity: 4, generation: 2 } as const;

function handoff(t: TestContext, limit: number) {
  const { cwd, env, codex } = makeLab(t);
  const store = { base: machineStore(String(env.HOME)), project: projectIdentity(cwd, env).id };
  const owner = { client: 'claude', session: 'first', cwd, env, remaining: 3 } as const;
  const runtime = codexRuntime(env, SESSION);
  const directory = join(runtime, 'orchestra');
  const active = { format: 1, initial: cwd, turn: 'turn' };
  const request = {
    session: SESSION, runtime, env, initial: cwd, profile: codex, plugin: SOURCE,
    call: 'one', name: 'start', mode: 'read-only', model: 'fixture', effort: 'medium',
    args: { role: 'reader', criteria: 'Read words', paths: ['src/words.ts'] },
  };

  writeRecord(getSessionPath(getHarnessDirectory(cwd, 'claude'), 'first', TIME),
    { time: TIME, prompt: 'read words' });
  writeRecord(getSessionPath(getHarnessDirectory(cwd, 'codex'), SESSION, TIME),
    { time: TIME, prompt: 'continue', client: 'codex', session: SESSION });
  writeRecord(join(runtime, 'memento/active.json'), active);
  writeRecord(join(directory, 'active.json'), active);
  setOption({ dataDir: codexStateRoot(env), sessionId: SESSION }, 'agent-limit', [String(limit)]);
  continueWork(owner, ['checkpoint', 'words', '1', 'started', 'read']);
  const [work] = listWork(store);

  assert.ok(work !== undefined);
  continueWork(owner, ['release', work.id, '1']);
  const command = (...args: readonly string[]) => execFileSync(process.execPath,
    [join(SOURCE, 'hooks/codex/memento/commands/main.ts'), 'handoff', ...args],
    { cwd, env: { ...env, CODEX_THREAD_ID: SESSION }, encoding: 'utf8', timeout: 10000 });

  command('claim', 'claude', 'first', 'words');

  const start = (call: string) => {
    const slot = currentSlot(request);

    assert.ok(slot !== undefined);

    return reserve(directory, { ...START, call, limit, slot });
  };
  const transfer = () => {
    command('release', work.id, '2');

    return continueWork({ ...owner, session: 'third' }, ['claim', 'codex', SESSION, 'words']);
  };

  return {
    directory, request, start, transfer, command, store,
    remaining: () => workRecord(store, work.id).remaining,
  };
}

test('three inherited launches set the limit and leave zero for the next claim', (t) => {
  const { directory, start, transfer } = handoff(t, 60);
  const first = start('one');

  assert.equal(first.kind, 'reserved');
  assert.deepEqual(start('one'), { kind: 'duplicate', id: first.id });
  const second = start('two');
  const third = start('three');

  assert.equal(second.kind, 'reserved');
  assert.equal(third.kind, 'reserved');
  assert.equal(start('four').kind, 'over-limit');
  const done = { generation: 2, state: 'completed' } as const;

  assert.ok(settle(directory, first.id, done));
  assert.ok(settle(directory, second.id, done));
  assert.ok(settle(directory, third.id, done));
  assert.match(transfer(), /"remaining":0/u);
  assert.deepEqual(snapshot(directory).jobs.map((job) => job.limit), [3, 3, 3]);
});

test('a failed start returns the inherited launch once and keeps its call id', async (t) => {
  const { directory, request, start, remaining } = handoff(t, 1);
  const jobs = new Map<string, AbortController>();
  const failed = await dispatch(request, jobs, () => Promise.reject(new Error('no worker')));

  assert.ok(typeof failed.id === 'string');
  const reply = await dispatch({ ...request, name: 'result', args: { id: failed.id } }, jobs);

  assert.equal(reply.state, 'failed');
  assert.equal(reply.text, 'no worker');
  assert.deepEqual(start('one'), { kind: 'duplicate', id: failed.id });
  assert.equal(remaining(), 3);
  const retry = start('retry');

  assert.equal(retry.kind, 'reserved');
  assert.equal(settle(directory, failed.id, { generation: 2, state: 'failed' }), false);
  assert.ok(settle(directory, retry.id, { generation: 2, state: 'running', thread: 'worker' }));
  assert.ok(settle(directory, retry.id, { generation: 2, state: 'failed' }));
  assert.equal(remaining(), 2);
  assert.equal(start('spent').kind, 'over-limit');
});

test('a failed start leaves the session allowance for the next handoff', (t) => {
  const { directory, start, transfer } = handoff(t, 1);
  const failed = start('one');

  assert.ok(settle(directory, failed.id, { generation: 2, state: 'failed' }));
  assert.match(transfer(), /"remaining":1/u);
});

test('selecting another checkpoint cannot bypass a spent handoff in the same session', (t) => {
  const { directory, request, start, command, store } = handoff(t, 60);
  const done = { generation: 2, state: 'completed' } as const;

  assert.ok(settle(directory, start('one').id, done));
  assert.ok(settle(directory, start('two').id, done));
  assert.ok(settle(directory, start('three').id, done));
  command('checkpoint', 'other', '1', 'started', 'read');
  const other = listWork(store).find((work) => work.point.task === 'other');

  assert.ok(other !== undefined);
  assert.throws(() => currentSlot({ ...request, args: { work: other.id } }), /inherited/u);
});
