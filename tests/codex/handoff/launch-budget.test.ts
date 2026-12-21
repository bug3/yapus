import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs, { readFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { setOption } from '../../../hooks/codex/orchestra/commands/set-option.ts';
import { currentSlot } from '../../../hooks/codex/orchestra/jobs/current-slot.ts';
import { dispatch } from '../../../hooks/codex/orchestra/jobs/dispatch.ts';
import {
  NATIVE_ROLE, reserve, settle, snapshot,
} from '../../../hooks/codex/orchestra/jobs/ledger.ts';
import { SOURCE } from '../../../hooks/codex/package/resolve-plugins.ts';
import { withLock } from '../../../hooks/shared/files/with-lock.ts';
import { writeRecord } from '../../../hooks/shared/files/write-record.ts';
import { continueWork } from '../../../hooks/shared/handoff/continue-work.ts';
import { projectIdentity } from '../../../hooks/shared/history/project-identity.ts';
import { listWork, workDirectory, workRecord } from '../../../hooks/shared/history/work-record.ts';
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

    return reserve(directory, { ...START, generation: slot.generation, call, limit, slot });
  };
  const transfer = () => {
    command('release', work.id, '2');

    return continueWork({ ...owner, session: 'third' }, ['claim', 'codex', SESSION, 'words']);
  };

  return {
    directory, request, start, transfer, command, store, owner, work,
    remaining: () => workRecord(store, work.id).remaining,
  };
}

test('refuses a second inherited claim and keeps the first task usable', (t) => {
  const { owner, store, work, request, command } = handoff(t, 60);

  continueWork(owner, ['checkpoint', 'other', '1', 'started', 'read']);
  const other = listWork(store).find((entry) => entry.point.task === 'other');

  assert.ok(other !== undefined);
  continueWork(owner, ['release', other.id, '1']);
  assert.throws(() => command('claim', 'claude', 'first', 'other'), /inherited/);
  assert.equal(workRecord(store, other.id).released, true);
  assert.equal(currentSlot(request)?.id, work.id);
  command('release', work.id, '2');
  command('claim', 'claude', 'first', 'other');
  assert.equal(currentSlot(request)?.id, other.id);
});

function interruptRefund(
  t: TestContext, job: { readonly directory: string; readonly id: string },
  refuse: (path: fs.PathLike) => boolean,
): void {
  const rename = fs.renameSync;
  const fault = t.mock.method(fs, 'renameSync', (...args: Parameters<typeof rename>) => {
    if (refuse(args[1])) {
      throw new Error('disk full');
    }

    rename(...args);
  });

  syncBuiltinESMExports();

  try {
    assert.throws(() => settle(job.directory, job.id, { generation: 2, state: 'failed' }),
      /disk full/);
  } finally {
    fault.mock.restore();
    syncBuiltinESMExports();
  }
}

test('retries an interrupted refund once without releasing a sibling process', (t) => {
  const { directory, start, store, work, remaining } = handoff(t, 60);
  const failed = start('one');
  const sibling = start('two');
  const failure = { generation: 2, state: 'failed' } as const;
  const record = join(workDirectory(store), `${ work.id }.json`);

  interruptRefund(t, { directory, id: failed.id }, (path) => path === record);
  assert.equal(remaining(), 1);
  assert.ok(settle(directory, failed.id, failure));
  assert.equal(settle(directory, failed.id, failure), false);
  assert.equal(remaining(), 2);
  assert.deepEqual(workRecord(store, work.id).processes, [process.pid]);
  assert.ok(settle(directory, sibling.id, { generation: 2, state: 'completed' }));
});

test('recovers an interrupted refund after crediting work but before retiring the job', (t) => {
  const { directory, start, remaining } = handoff(t, 60);
  const failed = start('one');

  interruptRefund(t, { directory, id: failed.id }, (path) =>
    path === join(directory, 'jobs.json') && remaining() === 3);
  assert.equal(snapshot(directory).jobs[0]?.state, 'failed');
  assert.deepEqual(start('one'), { kind: 'duplicate', id: failed.id });
  assert.equal(remaining(), 3);
});

test('charges a failed start to the session when no checkpoint is selected', (t) => {
  const { directory, request, command, work } = handoff(t, 1);

  command('release', work.id, '2');
  assert.equal(currentSlot(request), undefined);
  const launch = { ...START, generation: 1, limit: 1 };
  const failed = reserve(directory, { ...launch, call: 'one' });

  assert.ok(settle(directory, failed.id, { generation: 1, state: 'failed' }));
  assert.equal(reserve(directory, { ...launch, call: 'retry' }).kind, 'over-limit');
});

test('refunds a failed start to the selected ordinary checkpoint and session', (t) => {
  const { directory, request, command, store, work, start } = handoff(t, 1);

  command('release', work.id, '2');
  command('checkpoint', 'ordinary', '1', 'started', 'read');
  const slot = currentSlot(request);

  assert.ok(slot !== undefined);
  assert.equal(slot.generation, 1);
  const failed = start('one');

  assert.equal(workRecord(store, slot.id).remaining, 0);
  assert.ok(settle(directory, failed.id, { generation: 1, state: 'failed' }));
  assert.equal(workRecord(store, slot.id).remaining, 1);
  assert.equal(start('retry').kind, 'reserved');
});

test('states which failed starts cost a launch on both pages', () => {
  const rule = 'If a managed worker fails to start, the session spends one launch unless '
    + 'Orchestra selected a checkpoint or an inherited task for that worker. With either '
    + 'selection, both the task and the session get the launch back.';

  assert.ok(readFileSync(join(SOURCE, 'docs/codex/orchestra.md'), 'utf8').includes(rule));
  assert.ok(readFileSync(join(SOURCE, 'docs/codex/memento.md'), 'utf8').includes(rule));
});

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

test('keeps the ledger available when checkpoint tree preparation is interrupted', (t) => {
  const { directory, command, request, start } = handoff(t, 60);
  const { env } = request;

  fs.writeFileSync(join(request.profile, 'git'), [
    '#!/bin/sh',
    'case " $* " in *" ls-files "*) kill -TERM "$PPID" ;; esac',
    'PATH="$ORIGINAL_PATH" exec git "$@"',
  ].join('\n'), { mode: 0o700 });
  env.ORIGINAL_PATH = env.PATH;
  env.PATH = `${ request.profile }:${ String(env.PATH) }`;
  assert.throws(() => command('checkpoint', 'words', '1', 'updated', 'read'),
    { signal: 'SIGTERM' });
  assert.equal(fs.existsSync(join(directory, 'write.lock')), false);
  assert.equal(start('one').kind, 'reserved');
});

test('refuses release while a native launch holds the ledger before publication', (t) => {
  const { directory, command, work, store, transfer } = handoff(t, 60);

  withLock(directory, () => {
    assert.throws(() => command('release', work.id, '2'), /Busy or abandoned lock/);
  });
  assert.equal(workRecord(store, work.id).released, false);
  assert.match(transfer(), /"remaining":3/u);
});

test('keeps a pending operator from handing off after the startup receipt is gone', (t) => {
  const { directory, command, request, work } = handoff(t, 60);
  const slot = currentSlot(request);

  assert.ok(slot !== undefined);
  reserve(directory, { ...START, call: 'native', role: NATIVE_ROLE, limit: 60, slot });
  fs.unlinkSync(join(directory, 'active.json'));
  assert.throws(() => command('release', work.id, '2'), /pending workers/);
});

test('refuses to refund an unbound operator on a generic failure', (t) => {
  const { directory, request, remaining, transfer } = handoff(t, 60);
  const slot = currentSlot(request);

  assert.ok(slot !== undefined);
  const { id } = reserve(directory, {
    ...START, call: 'native', role: NATIVE_ROLE, limit: 60, slot,
  });
  const failure = { generation: 2, state: 'failed' } as const;

  assert.equal(settle(directory, id, failure), false);
  assert.equal(remaining(), 2);
  assert.throws(transfer, /pending workers/);
  assert.ok(settle(directory, id, { generation: 2, state: 'running', thread: 'child' }));
  assert.ok(settle(directory, id, failure));
  assert.match(transfer(), /"remaining":2/u);
});
