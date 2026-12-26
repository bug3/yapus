import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { agentReport } from '../../../hooks/codex/orchestra/commands/agent-report.ts';
import { runCheck } from '../../../hooks/codex/orchestra/commands/run-check.ts';
import { setOption } from '../../../hooks/codex/orchestra/commands/set-option.ts';
import { dispatch } from '../../../hooks/codex/orchestra/jobs/dispatch.ts';
import {
  endReservation, ledger, recordFolder, reserve, settle, snapshot, splitByCharge,
} from '../../../hooks/codex/orchestra/jobs/ledger.ts';
import type { Invocation } from '../../../hooks/codex/orchestra/register.ts';
import { getTools } from '../../../hooks/codex/orchestra/mcp/get-tools.ts';
import { prepareTask } from '../../../hooks/codex/orchestra/roles/prepare-task.ts';
import { workerCalls } from '../../../hooks/codex/autonomia/afk/door/worker-calls.ts';
import { verdict } from '../../../hooks/codex/orchestra/review/verdict.ts';
import { readChange } from '../../../hooks/codex/orchestra/review/read-change.ts';
import { isRole } from '../../../hooks/codex/orchestra/roles/roles.ts';
import { sources } from '../../../hooks/codex/orchestra/roles/sources.ts';
import { jobEvidence } from '../../../hooks/codex/session/job-evidence.ts';
import { readRecord } from '../../../hooks/shared/files/read-record.ts';
import { writeRecord } from '../../../hooks/shared/files/write-record.ts';
import { projectIdentity } from '../../../hooks/shared/history/project-identity.ts';
import { treeStamp } from '../../../hooks/shared/history/tree-stamp.ts';
import {
  openWork, updateWork, workDirectory, workRecord,
} from '../../../hooks/shared/history/work-record.ts';
import { readMode } from '../../../hooks/shared/settings/read-mode.ts';
import { codexStateRoot } from '../../../hooks/shared/store/layout/machine-store.ts';
import { writeRunState } from '../../../hooks/claude/autonomia/afk/state/write-run-state.ts';
import { getRunState } from '../../hooks/claude/shared/afk/helpers/make-afk-run.ts';
import { writeReview } from '../autonomia/hooks/helpers/write-review.ts';
import { runGit } from '../../helpers/run-git.ts';
import { type Lab, makeLab } from '../fixtures/make-lab.ts';

const START = {
  role: 'builder', call: 'new', limit: 60, capacity: 2, tree: 'tree', generation: 1,
  paths: ['src/words.ts'],
} as const;
const BASE = 'a'.repeat(40);
const HEAD = 'b'.repeat(40);
const HOUR_MS = 3600000;
const UPTIME_SECONDS = 3600;
const MACHINE_START = Date.now() - UPTIME_SECONDS * 1000;
const BEFORE_START = MACHINE_START - HOUR_MS;
// Within the time the clock may be off by.
const JUST_BEFORE_START = MACHINE_START - 30000;

// Writes the time and the controller of every job's last record, as a ledger read after a
// restart holds them. The controller's pid is in use by default, by the test's own parent.
function backdate(t: TestContext, directory: string, { updated, pid = process.ppid }: {
  readonly updated: number; readonly pid?: number;
}): void {
  t.mock.method(os, 'uptime', () => UPTIME_SECONDS);
  const { jobs, ...rest } = snapshot(directory);

  writeRecord(ledger(directory), {
    ...rest,
    jobs: jobs.map((job) => ({ ...job, updated, ...job.pid === undefined ? {} : { pid } })),
  });
}

// A job's folder on disk under the lab's runtime, as openFolder lays it out.
function folderIn(lab: Lab) {
  const root = join(lab.root, 'orchestra', 'workers', 'job');

  mkdirSync(root, { recursive: true });

  return {
    root, tree: join(root, 'tree'), git: join(root, 'git'), tmp: join(root, 'tmp'), base: BASE,
    branch: 'yapus/builder/job',
  };
}

function landedIn(lab: Lab) {
  return {
    ...folderIn(lab), ref: 'refs/yapus/jobs/job', head: HEAD, commits: [HEAD],
    paths: ['src/words.ts'], left: [],
  };
}

test('binds a job to its owner and debits the last transferred right exactly once', (t) => {
  const lab = makeLab(t);
  const project = projectIdentity(lab.cwd, lab.env);
  const store = { project: project.id, base: lab.root };
  const session = { client: 'codex', session: 'fresh' } as const;
  const work = openWork(store, {
    source: { ...session, line: 1 }, task: 'cache', decisions: [], next: 'check', summary: 'ttl',
  }, { stamp: treeStamp(project, lab.env), remaining: 1 });
  const slot = { ...session, store, id: work.id, generation: work.generation };
  const dir = join(lab.root, 'orchestra');
  const first = reserve(dir, { ...START, slot });

  assert.equal(first.kind, 'reserved');
  assert.equal(reserve(dir, { ...START, slot }).kind, 'duplicate');
  assert.equal(workRecord(store, work.id).remaining, 0);
  assert.equal(updateWork(store, slot, { released: true }), false);
  assert.equal(settle(dir, first.id, { generation: 1, state: 'cancelled' }), true);
  assert.equal(reserve(dir, { ...START, call: 'too-many', slot }).kind, 'over-limit');
  assert.equal(updateWork(store, slot, { released: true }), true);
  assert.equal(snapshot(dir).jobs.length, 1);
});

test('limits overlap separately from concurrency and total launches', (t) => {
  const { root } = makeLab(t);
  const start = { ...START, limit: 3 };
  const first = reserve(root, start);

  assert.equal(first.kind, 'reserved');
  assert.equal(reserve(root, { ...start, call: 'overlap' }).kind, 'busy');
  assert.equal(reserve(root, { ...start, paths: ['b'], call: 'free' }).kind, 'reserved');
  assert.equal(reserve(root, { ...start, paths: ['c'], call: 'full' }).kind, 'busy');
  assert.equal(reserve(root, start).kind, 'duplicate');
  assert.equal(settle(root, first.id, { generation: 1, state: 'completed' }), true);
  const last = reserve(root, { ...start, paths: ['c'], call: 'last' });

  assert.equal(last.kind, 'reserved');
  assert.equal(settle(root, last.id, { generation: 1, state: 'completed' }), true);
  assert.equal(reserve(root, { ...start, paths: ['d'], call: 'spent' }).kind, 'over-limit');
  const report = agentReport(root);

  assert.equal(report.denied, 3);
  assert.equal(report.repeats, 1);
  assert.equal(report.pending, 1);
});

test('ends a native reservation once and keeps its launch, unlike a managed failed start', (t) => {
  const lab = makeLab(t);
  const project = projectIdentity(lab.cwd, lab.env);
  const store = { project: project.id, base: lab.root };
  const session = { client: 'codex', session: 'fresh' } as const;
  const work = openWork(store, {
    source: { ...session, line: 1 }, task: 'read', decisions: [], next: 'check', summary: 'read',
  }, { stamp: treeStamp(project, lab.env), remaining: 3 });
  const slot = { ...session, store, id: work.id, generation: work.generation };
  const dir = join(lab.root, 'orchestra');
  const start = {
    role: 'mcp-operator', route: 'native', limit: 60, capacity: 4, tree: '', generation: 1, slot,
  } as const;
  const failed = reserve(dir, { ...start, call: 'failed' });
  const stopped = reserve(dir, { ...start, call: 'stopped' });
  const managed = reserve(dir, { ...START, capacity: 4, call: 'managed', slot });

  assert.equal(workRecord(store, work.id).remaining, 0);
  assert.equal(endReservation(dir, managed.id, { generation: 1, state: 'failed' }), false);
  assert.equal(endReservation(dir, failed.id, { generation: 2, state: 'failed' }), false);
  assert.equal(endReservation(dir, failed.id, { generation: 1, state: 'failed', text: 'cap' }),
    true);
  assert.equal(endReservation(dir, failed.id, { generation: 1, state: 'failed' }), false);
  assert.equal(settle(dir, failed.id, { generation: 1, state: 'running', thread: 'a' }), false);
  assert.equal(endReservation(dir, stopped.id, { generation: 1, state: 'cancelled' }), true);
  assert.equal(endReservation(dir, stopped.id, { generation: 1, state: 'cancelled' }), false);
  assert.equal(settle(dir, stopped.id, { generation: 1, state: 'completed' }), false);
  assert.equal(workRecord(store, work.id).remaining, 0);
  assert.equal(settle(dir, managed.id, { generation: 1, state: 'failed' }), true);
  assert.equal(workRecord(store, work.id).remaining, 1);
  const { charged, refunded } = splitByCharge(dir);

  assert.deepEqual([charged, refunded].map((jobs) => jobs.map((job) => job.call)),
    [['failed', 'stopped'], ['managed']]);
  assert.deepEqual(snapshot(dir).jobs.map((job) => [job.call, job.state]),
    [['failed', 'failed'], ['stopped', 'cancelled'], ['managed', 'failed']]);
  // Memento counts the jobs on disk as launches; a refunded start leaves them.
  const { jobs, failedStarts } = readRecord(ledger(dir));

  assert.ok(Array.isArray(jobs) && Array.isArray(failedStarts));
  assert.deepEqual([jobs.length, failedStarts.length], [2, 1]);
});

function call(lab: Lab, name: string, id: string): Invocation {
  return {
    call: 'fixture-call', name, args: { id }, session: 'current', initial: lab.cwd,
    runtime: lab.root, profile: lab.codex, plugin: lab.root, model: '', effort: '',
    mode: '', env: lab.env,
  };
}

const PATCH = 'diff --git a/new file b/new file\nnew file mode 100644\n'
  + '--- /dev/null\n+++ b/new file\t\n@@ -0,0 +1 @@\n+added\n';

function finishRequest(lab: Lab, patch = PATCH) {
  const request = call(lab, 'start', '');
  const state = getRunState(lab.cwd, request.session, new Date().toISOString());
  const dataDir = codexStateRoot(lab.env);

  setOption({ dataDir, sessionId: request.session }, 'switch', ['on']);
  writeRunState(dataDir, request.session, state);
  const hash = writeReview(state.runDirectory, patch);

  writeFileSync(join(lab.cwd, 'src/words.ts'), 'outside\n');
  writeFileSync(join(lab.cwd, '.git/info/exclude'), '.yapus/\n');

  return {
    state, hash, request: {
      ...request, plugin: join(import.meta.dirname, '../../..'), effort: 'high', model: 'parent',
      args: { role: 'diff-reviewer', criteria: 'wrong', finishItem: 'F1' },
    },
  };
}

test('advertises finishItem on start', () => {
  assert.partialDeepStrictEqual(getTools()[0], {
    name: 'start', inputSchema: { properties: { finishItem: { type: 'string' } } },
  });
});

test('reviews the prepared patch against the finish item and reserves its judge', async (t) => {
  const lab = makeLab(t);
  const { state, hash, request } = finishRequest(lab);
  const task = prepareTask(request);

  assert.deepEqual(JSON.parse(task.input), {
    criteria: 'Keep the parser backwards compatible', diff: PATCH,
  });
  const jobs = new Map<string, AbortController>();
  const { id } = await dispatch(request, jobs, (parent, opening, notify) => {
    assert.equal(parent.session, 'current');
    opening.started('worker');

    return Promise.resolve({
      threadId: 'worker', close: () => Promise.resolve(), server: {
        close: () => undefined, stopped: new Promise<void>(() => undefined),
        call() {
          notify('item/completed', {
            threadId: 'worker', item: { type: 'agentMessage', text: 'APPROVE' },
          });
          notify('turn/completed', {
            threadId: 'worker', turn: { id: 'turn', status: 'completed' },
          });

          return Promise.resolve({ turn: { id: 'turn' } });
        },
      },
    });
  });
  const directory = join(lab.root, 'orchestra');

  assert.partialDeepStrictEqual(snapshot(directory).jobs[0], {
    id, paths: ['new file'], review: { runId: state.runId, item: 'F1', judgeRow: 1, hash },
  });
  const answer = await dispatch(call(lab, 'result', String(id)), jobs);

  assert.equal(answer.verdict, 'APPROVE');
  assert.equal((await dispatch({ ...request, call: 'again' }, jobs,
    () => Promise.reject(new Error('duplicate start')))).state, 'duplicate');
});

function guardedFiles(request: Invocation) {
  const guarded = workerCalls({
    ...request, home: request.env.HOME ?? '', event: 'PreToolUse',
    root: request.plugin, version: '1', dependencies: [],
    input: { tool_name: 'mcp__yapus_orchestra__start', tool_input: request.args },
  });

  assert.equal(guarded.kind, 'calls');

  return guarded.calls.map((read) => read.tool_input);
}

function fromSubdirectory(lab: Lab, patch: string): Invocation {
  const { state, request } = finishRequest(lab, patch);
  const initial = join(lab.cwd, 'src');

  writeRunState(codexStateRoot(lab.env), request.session, {
    ...state, workRoot: initial, projectRoot: initial,
  });

  return { ...request, initial };
}

const INSIDE = PATCH.replaceAll('new file\t', 'src/a.ts\t').replace(
  'a/new file b/new file', 'a/src/a.ts b/src/a.ts');
const PRIVATE = '.yapus/memory/x';

test('guards every prepared path from the top when the session began below it', (t) => {
  const lab = makeLab(t);
  const request = fromSubdirectory(lab, INSIDE + PATCH);

  assert.deepEqual(guardedFiles(request), [
    { file_path: join(lab.cwd, 'new file') }, { file_path: join(lab.cwd, 'src/a.ts') },
  ]);
  assert.deepEqual(prepareTask(request).change.paths, ['new file', 'src/a.ts']);
});

test('refuses a private path outside the session subdirectory', async (t) => {
  const request = fromSubdirectory(makeLab(t), INSIDE + INSIDE.replaceAll('src/a.ts', PRIVATE));

  await assert.rejects(dispatch(request, new Map(), () => Promise.reject(new Error('sent'))),
    /private state/u);
});

function withoutPrefixes(lab: Lab, path: string) {
  runGit(['config', 'diff.noprefix', 'true'], lab.cwd);
  mkdirSync(join(lab.cwd, '.yapus/memory'), { recursive: true });
  writeFileSync(join(lab.cwd, path), 'new\n');
  runGit(['add', '-f', path], lab.cwd);

  return finishRequest(lab, runGit(['diff', '--cached', '--binary'], lab.cwd)).request;
}

test('guards the complete prepared path with diff.noprefix', (t) => {
  const lab = makeLab(t);

  assert.deepEqual(guardedFiles(withoutPrefixes(lab, 'src/a.ts')),
    [{ file_path: join(lab.cwd, 'src/a.ts') }]);
});

test('takes a REWORK on the complete prepared path with diff.noprefix', (t) => {
  const { change } = prepareTask(withoutPrefixes(makeLab(t), 'src/a.ts'));

  assert.equal(verdict('REWORK\nsrc/a.ts:1 loses a word', change.paths), 'REWORK');
});

test('refuses a private prepared path with diff.noprefix', async (t) => {
  const request = withoutPrefixes(makeLab(t), PRIVATE);

  await assert.rejects(dispatch(request, new Map(), () => Promise.reject(new Error('sent'))),
    /private state/u);
});

test('reads a prepared root file with diff.noprefix', (t) => {
  const { change } = prepareTask(withoutPrefixes(makeLab(t), 'root'));

  assert.deepEqual(change.paths, ['root']);
});

test('keeps a binary marker after a carriage return inside a content line', (t) => {
  const { request } = finishRequest(makeLab(t), PATCH.replace('added', 'text\rBinary files x'));

  assert.deepEqual(prepareTask(request).change.paths, ['new file']);
});

test('refuses a changed judge file before launching the reviewer', (t) => {
  const { state, request } = finishRequest(makeLab(t));

  writeFileSync(join(state.runDirectory, 'judge/F1.diff'), PATCH.replace('added', 'edited'));
  assert.throws(() => prepareTask(request), /judge/u);
});

test('refuses a private path on the old side of a prepared rename', async (t) => {
  const { request } = finishRequest(makeLab(t), 'diff --git a/.yapus/memory/old b/new\n'
    + 'similarity index 100%\nrename from .yapus/memory/old\nrename to new\n');

  await assert.rejects(dispatch(request, new Map(), () => Promise.reject(new Error('sent'))),
    /private state/u);
});

test('refuses an oversized prepared patch', (t) => {
  const { request } = finishRequest(makeLab(t), PATCH.replace('added', 'a'.repeat(128 * 1024)));

  assert.throws(() => prepareTask(request), /incomplete/u);
});

test('refuses finishItem for another role or a revision', async (t) => {
  const { request } = finishRequest(makeLab(t));
  const open = () => Promise.reject(new Error('sent'));

  await assert.rejects(dispatch({
    ...request, args: { ...request.args, role: 'web-researcher' },
  }, new Map(), open), /finishItem/u);
  await assert.rejects(dispatch({
    ...request, args: { ...request.args, finishItem: 'R0' },
  }, new Map(), open), /finishItem/u);
});

test('reads a finished review as stale once a commit empties its diff', async (t) => {
  const lab = makeLab(t);
  const dir = join(lab.root, 'orchestra');

  writeFileSync(join(lab.cwd, 'src/words.ts'), 'export const count = 1;\n');
  const { tree } = readChange(lab.cwd, lab.env);
  const { id } = reserve(dir, { ...START, role: 'diff-reviewer', tree });

  settle(dir, id, { generation: 1, state: 'completed', verdict: 'APPROVE', text: 'APPROVE' });
  assert.equal((await dispatch(call(lab, 'result', id), new Map())).verdict, 'APPROVE');
  runGit(['commit', '-qam', 'test(project): land the reviewed change'], lab.cwd);
  assert.deepEqual(await dispatch(call(lab, 'result', id), new Map()), {
    id, state: 'stale', detail: 'The reviewed tree changed. Request a new review',
  });
});

test('reads a review from a base as current once the same content is committed', async (t) => {
  const lab = makeLab(t);
  const dir = join(lab.root, 'orchestra');
  const base = runGit(['rev-parse', 'HEAD'], lab.cwd).trim();

  writeFileSync(join(lab.cwd, 'src/words.ts'), 'export const count = 1;\n');
  const { tree, content = '' } = readChange(lab.cwd, lab.env, base);
  const { id } = reserve(dir, { ...START, role: 'diff-reviewer', tree, content, base });

  settle(dir, id, { generation: 1, state: 'completed', verdict: 'APPROVE', text: 'APPROVE' });
  runGit(['commit', '-qam', 'test(project): land the reviewed change'], lab.cwd);
  assert.equal((await dispatch(call(lab, 'result', id), new Map())).verdict, 'APPROVE');
});

test('gives the findings of a stale REWORK, which a commit leaves open', async (t) => {
  const lab = makeLab(t);
  const dir = join(lab.root, 'orchestra');

  writeFileSync(join(lab.cwd, 'src/words.ts'), 'export const count = 1;\n');
  const { tree } = readChange(lab.cwd, lab.env);
  const { id } = reserve(dir, { ...START, role: 'diff-reviewer', tree });
  const text = 'REWORK\nsrc/words.ts:1 drops the function';

  settle(dir, id, { generation: 1, state: 'completed', verdict: 'REWORK', text });
  runGit(['commit', '-qam', 'test(project): land the reviewed change'], lab.cwd);
  const reply = await dispatch(call(lab, 'result', id), new Map());

  assert.deepEqual([reply.state, reply.text], ['stale', text]);
});

test('writes a job unknown once its controller process is gone and keeps its reservation',
  async (t) => {
    const lab = makeLab(t);
    const dir = join(lab.root, 'orchestra');
    const { id } = reserve(dir, START);
    const [job] = snapshot(dir).jobs;
    const { pid } = spawnSync(process.execPath, ['--version']);

    writeRecord(ledger(dir), { format: 1, denied: 0, repeats: 0, jobs: [{ ...job, pid }] });
    assert.equal((await dispatch(call(lab, 'status', id), new Map())).state, 'unknown');
    assert.equal(snapshot(dir).jobs[0]?.state, 'unknown');
    assert.equal(reserve(dir, { ...START, call: 'overlap' }).kind, 'busy');
    assert.equal(reserve(dir, { ...START, call: 'spent', limit: 1 }).kind, 'over-limit');
    assert.equal(agentReport(dir).pending, 1);
  });

test('an unknown boot time preserves paths, limits and later restart evidence', async (t) => {
  const lab = makeLab(t);
  const dir = join(lab.root, 'orchestra');
  const { id } = reserve(dir, START);
  const { pid } = spawnSync(process.execPath, ['--version']);

  assert.ok(pid > 0);
  backdate(t, dir, { updated: 0, pid });
  const clock = t.mock.method(os, 'uptime', () => {
    throw Object.assign(new Error('no boot clock'), { code: 'ERR_SYSTEM_ERROR' });
  });

  assert.equal((await dispatch(call(lab, 'status', id), new Map())).state, 'unknown');
  assert.equal(snapshot(dir).jobs[0]?.updated, 0);
  assert.equal(reserve(dir, { ...START, call: 'again' }).kind, 'busy');
  assert.equal(reserve(dir, { ...START, call: 'spent', limit: 1 }).kind, 'over-limit');
  clock.mock.restore();
  assert.equal(reserve(dir, { ...START, call: 'recovered' }).kind, 'reserved');
  assert.equal(snapshot(dir).jobs[0]?.state, 'failed');
});

test('a forward wall clock step cannot release another live controller', (t) => {
  const dir = join(makeLab(t).root, 'orchestra');
  const now = Date.now();

  reserve(dir, START);
  backdate(t, dir, { updated: now });
  t.mock.method(Date, 'now', () => now + 2 * HOUR_MS);

  assert.equal(reserve(dir, { ...START, call: 'again' }).kind, 'busy');
  assert.equal(snapshot(dir).jobs[0]?.state, 'reserved');
});

test('zero uptime is insufficient evidence of a reboot', (t) => {
  const dir = join(makeLab(t).root, 'orchestra');

  reserve(dir, START);
  backdate(t, dir, { updated: BEFORE_START });
  t.mock.method(os, 'uptime', () => 0);

  assert.equal(reserve(dir, { ...START, call: 'again' }).kind, 'busy');
});

test('a completed job from an older controller retains its result', (t) => {
  const dir = join(makeLab(t).root, 'orchestra');
  const { id } = reserve(dir, START);

  settle(dir, id, { generation: 1, state: 'completed', text: 'done' });
  backdate(t, dir, { updated: BEFORE_START });
  const clock = t.mock.method(os, 'uptime', () => UPTIME_SECONDS);

  assert.equal(reserve(dir, { ...START, call: 'again' }).kind, 'reserved');
  const [first] = snapshot(dir).jobs;

  assert.equal(first?.state, 'completed');
  assert.equal(first.text, 'done');
  assert.equal(clock.mock.callCount(), 0);
});

test('current and completed jobs need no boot clock', (t) => {
  const dir = join(makeLab(t).root, 'orchestra');
  const clock = t.mock.method(os, 'uptime', () => assert.fail('unexpected boot time read'));
  const { id } = reserve(dir, START);

  assert.equal(reserve(dir, { ...START, call: 'overlap' }).kind, 'busy');
  settle(dir, id, { generation: 1, state: 'completed' });
  assert.equal(reserve(dir, { ...START, call: 'again' }).kind, 'reserved');
  assert.equal(clock.mock.callCount(), 0);
});

test('frees the place of a job that a restart of the machine ended', async (t) => {
  const lab = makeLab(t);
  const dir = join(lab.root, 'orchestra');
  const { id } = reserve(dir, START);

  settle(dir, id, { generation: 1, state: 'running', thread: 'lost' });
  backdate(t, dir, { updated: BEFORE_START });

  const reply = await dispatch(call(lab, 'status', id), new Map());

  assert.equal(reply.state, 'failed');
  assert.match(String(snapshot(dir).jobs[0]?.text), /restarted/);
  assert.equal(reserve(dir, { ...START, call: 'again' }).kind, 'reserved');
  assert.equal(snapshot(dir).jobs.length, 2);
});

test('starts a job once a restart ended every job that held a place', (t) => {
  const lab = makeLab(t);
  const dir = join(lab.root, 'orchestra');

  reserve(dir, { ...START, paths: ['src/first.ts'] });
  reserve(dir, { ...START, call: 'second', paths: ['src/second.ts'] });
  backdate(t, dir, { updated: BEFORE_START });

  assert.equal(reserve(dir, { ...START, call: 'third' }).kind, 'reserved');
});

test('frees a job left unknown before the restart', (t) => {
  const lab = makeLab(t);
  const dir = join(lab.root, 'orchestra');
  const { id } = reserve(dir, START);

  settle(dir, id, { generation: 1, state: 'unknown' });
  backdate(t, dir, { updated: BEFORE_START });

  assert.equal(reserve(dir, { ...START, call: 'again' }).kind, 'reserved');
});

test('frees a job written just before a quick restart once its controller is gone', (t) => {
  const lab = makeLab(t);
  const dir = join(lab.root, 'orchestra');
  const { pid } = spawnSync(process.execPath, ['--version']);

  reserve(dir, START);
  backdate(t, dir, { updated: JUST_BEFORE_START, pid });

  assert.equal(reserve(dir, { ...START, call: 'again' }).kind, 'reserved');
});

test('keeps a job this controller runs, whatever the clock says', (t) => {
  const lab = makeLab(t);
  const dir = join(lab.root, 'orchestra');

  reserve(dir, START);
  backdate(t, dir, { updated: BEFORE_START, pid: process.pid });

  assert.equal(reserve(dir, { ...START, call: 'again' }).kind, 'busy');
});

test('keeps a native job written before the restart', (t) => {
  const lab = makeLab(t);
  const dir = join(lab.root, 'orchestra');

  reserve(dir, { ...START, route: 'native' });
  backdate(t, dir, { updated: BEFORE_START });

  assert.equal(reserve(dir, { ...START, call: 'again' }).kind, 'busy');
});

test('keeps the place of a job written since the machine started', (t) => {
  const lab = makeLab(t);
  const dir = join(lab.root, 'orchestra');
  const { id } = reserve(dir, START);

  settle(dir, id, { generation: 1, state: 'unknown' });

  assert.equal(reserve(dir, { ...START, call: 'again' }).kind, 'busy');
});

test('lets the work of a job that a restart ended be handed over', async (t) => {
  const lab = makeLab(t);
  const project = projectIdentity(lab.cwd, lab.env);
  const store = { project: project.id, base: lab.root };
  const work = openWork(store, {
    source: { client: 'codex', session: 'fresh', line: 1 }, task: 'cache', decisions: [],
    next: 'check', summary: 'ttl',
  }, { stamp: treeStamp(project, lab.env), remaining: 2 });
  const dir = join(lab.root, 'orchestra');
  const { id } = reserve(dir, { ...START, slot: {
    store, id: work.id, generation: work.generation, client: 'codex', session: 'fresh',
  } });

  settle(dir, id, { generation: 1, state: 'running', thread: 'lost' });
  backdate(t, dir, { updated: BEFORE_START });
  // The work record holds the pid of the same controller.
  writeRecord(join(workDirectory(store), `${ work.id }.json`),
    { ...workRecord(store, work.id), processes: [process.ppid] });
  await dispatch(call(lab, 'status', id), new Map());

  assert.deepEqual(workRecord(store, work.id).processes, []);
  assert.equal(workRecord(store, work.id).remaining, 1);
});

test('frees the place of a lost job whose work record is gone', (t) => {
  const lab = makeLab(t);
  const dir = join(lab.root, 'orchestra');
  const slot = {
    store: { project: 'none', base: lab.root }, id: 'gone', generation: 1,
    client: 'codex', session: 'fresh',
  } as const;

  reserve(dir, START);
  backdate(t, dir, { updated: BEFORE_START });
  const { jobs, ...rest } = snapshot(dir);

  writeRecord(ledger(dir), { ...rest, jobs: jobs.map((job) => ({ ...job, slot })) });

  assert.equal(reserve(dir, { ...START, call: 'again' }).kind, 'reserved');
});

test('lists a job whose controller process is gone with the folder it recorded', async (t) => {
  const lab = makeLab(t);
  const dir = join(lab.root, 'orchestra');
  const { id } = reserve(dir, START);
  const folder = folderIn(lab);

  recordFolder(dir, id, { generation: 1, folder });
  const [job] = snapshot(dir).jobs;
  const { pid } = spawnSync(process.execPath, ['--version']);

  writeRecord(ledger(dir), { format: 1, denied: 0, repeats: 0, jobs: [{ ...job, pid }] });
  const reply = await dispatch(call(lab, 'status', id), new Map());

  assert.equal(reply.state, 'unknown');
  assert.partialDeepStrictEqual(agentReport(dir).jobs, [{ id, folder: folder.root }]);
  assert.equal(JSON.stringify(reply.folder), JSON.stringify({
    tree: folder.tree, git: folder.git, branch: folder.branch, base: BASE,
  }));
});

test('names the landing command of a completed job with commits in its folder', async (t) => {
  const lab = makeLab(t);
  const dir = join(lab.root, 'orchestra');
  const { id } = reserve(dir, START);
  const folder = landedIn(lab);

  settle(dir, id, { generation: 1, state: 'completed', verdict: 'COMMITTED', folder });
  const reply = await dispatch(call(lab, 'status', id), new Map());

  const pick = `git cherry-pick --no-commit -Xno-renames ${ BASE }..${ HEAD }`;

  assert.ok(String(reply.land).endsWith(pick));
  assert.equal(JSON.stringify(reply.folder), JSON.stringify({
    tree: folder.tree, git: folder.git, branch: folder.branch, base: BASE, head: HEAD,
    commits: [HEAD],
  }));
});

test('names no landing command for a failed job whose folder holds commits', async (t) => {
  const lab = makeLab(t);
  const dir = join(lab.root, 'orchestra');
  const { id } = reserve(dir, START);
  const folder = landedIn(lab);

  settle(dir, id, { generation: 1, state: 'failed', text: 'Left uncommitted', folder });
  const reply = await dispatch(call(lab, 'status', id), new Map());

  assert.equal(reply.land, undefined);
  assert.equal(JSON.stringify(reply.folder), JSON.stringify({
    tree: folder.tree, git: folder.git, branch: folder.branch, base: BASE, head: HEAD,
    commits: [HEAD],
  }));
});

test('leaves a job as written while its controller process is alive', async (t) => {
  const lab = makeLab(t);
  const dir = join(lab.root, 'orchestra');
  const { id } = reserve(dir, START);

  assert.equal((await dispatch(call(lab, 'status', id), new Map())).state, 'unknown');
  assert.equal(snapshot(dir).jobs[0]?.state, 'reserved');
});

test('reads a finished review as stale once an untracked file joins the tree', async (t) => {
  const lab = makeLab(t);
  const dir = join(lab.root, 'orchestra');

  writeFileSync(join(lab.cwd, 'src/words.ts'), 'export const count = 1;\n');
  const { tree } = readChange(lab.cwd, lab.env);
  const { id } = reserve(dir, { ...START, role: 'diff-reviewer', tree });

  settle(dir, id, { generation: 1, state: 'completed', verdict: 'APPROVE', text: 'APPROVE' });
  writeFileSync(join(lab.cwd, 'src/later.ts'), 'export const later = 1;\n');
  assert.deepEqual(await dispatch(call(lab, 'status', id), new Map()), {
    id, state: 'stale', detail: 'The reviewed tree changed. Request a new review',
  });
});

test('uses original session precedence, verifies checks and keeps command failures', (t) => {
  const lab = makeLab(t);
  const target = { dataDir: codexStateRoot(lab.env), sessionId: 'current' };
  const dir = join(lab.root, 'orchestra');

  setOption(target, 'switch', ['off', '--global']);
  setOption(target, 'switch', ['on']);
  setOption(target, 'agent-limit', ['1']);
  assert.deepEqual(readMode(target.dataDir, 'other').kind, 'value');
  assert.match(JSON.stringify(readMode(target.dataDir, 'current')), /"value":"on"/);
  assert.match(JSON.stringify(readMode(target.dataDir, 'other')), /"value":"off"/);
  assert.throws(() => setOption(target, 'agent-limit', ['-1']));
  writeRecord(join(dir, 'active.json'), { format: 1 });
  assert.equal(runCheck(dir, [process.execPath, '-e', 'process.exitCode=1'], lab).exit, 1);
  assert.equal(runCheck(dir, [process.execPath, '--version'], lab).exit, 0);
  assert.equal(jobEvidence(lab.root, lab.env, 'current').evidence?.exit, 0);
  assert.equal(jobEvidence(lab.root, lab.env, 'current').remaining, 1);
  reserve(dir, START);
  assert.throws(() => jobEvidence(lab.root, lab.env, 'current'), /Reconcile/);
});

test('rejects invented role names and sources outside the declared project', (t) => {
  const lab = makeLab(t);

  assert.equal(isRole('hybrid'), false);
  assert.equal(isRole('reader'), true);
  assert.throws(() => sources(lab.cwd, ['../private.ts']));
  assert.throws(() => sources(lab.cwd, ['.yapus/sessions/private.jsonl']));
  assert.match(sources(lab.cwd, ['src/words.ts']).text, /firstLetters/);
});

test('native jobs keep capacity past the role timeout', (t) => {
  const lab = makeLab(t);
  const dir = join(lab.root, 'orchestra');
  const start = { ...START, paths: [], route: 'native', limit: 3 } as const;

  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  reserve(dir, { ...start, role: 'reader' });
  reserve(dir, { ...start, call: 'plan', role: 'plan-writer' });
  t.mock.timers.tick(120001);
  assert.equal(reserve(dir, { ...START, call: 'next' }).kind, 'busy');
});

test('a pending native job still blocks handoff past the role timeout', (t) => {
  const lab = makeLab(t);
  const dir = join(lab.root, 'orchestra');

  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  reserve(dir, { ...START, role: 'reader', route: 'native' });
  t.mock.timers.tick(120001);
  assert.throws(() => jobEvidence(lab.root, lab.env, 'current'), /Reconcile/);
});
