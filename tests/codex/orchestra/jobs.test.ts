import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { uptime } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { agentReport } from '../../../hooks/codex/orchestra/commands/agent-report.ts';
import { runCheck } from '../../../hooks/codex/orchestra/commands/run-check.ts';
import { setOption } from '../../../hooks/codex/orchestra/commands/set-option.ts';
import { dispatch } from '../../../hooks/codex/orchestra/jobs/dispatch.ts';
import {
  endReservation, ledger, recordFolder, reserve, settle, snapshot, splitByCharge,
} from '../../../hooks/codex/orchestra/jobs/ledger.ts';
import type { Invocation } from '../../../hooks/codex/orchestra/register.ts';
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
import { runGit } from '../../helpers/run-git.ts';
import { type Lab, makeLab } from '../fixtures/make-lab.ts';

const START = {
  role: 'builder', call: 'new', limit: 60, capacity: 2, tree: 'tree', generation: 1,
  paths: ['src/words.ts'],
} as const;
const BASE = 'a'.repeat(40);
const HEAD = 'b'.repeat(40);
const HOUR_MS = 3600000;
const MACHINE_START = Date.now() - uptime() * 1000;
const BEFORE_START = MACHINE_START - HOUR_MS;
// Within the time the clock may be off by.
const JUST_BEFORE_START = MACHINE_START - 30000;

// Writes the time and the controller of every job's last record, as a ledger read after a
// restart holds them. The controller's pid is in use by default, by the test's own parent.
function backdate(directory: string, { updated, pid = process.ppid }: {
  readonly updated: number; readonly pid?: number;
}): void {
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

test('frees the place of a job that a restart of the machine ended', async (t) => {
  const lab = makeLab(t);
  const dir = join(lab.root, 'orchestra');
  const { id } = reserve(dir, START);

  settle(dir, id, { generation: 1, state: 'running', thread: 'lost' });
  backdate(dir, { updated: BEFORE_START });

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
  backdate(dir, { updated: BEFORE_START });

  assert.equal(reserve(dir, { ...START, call: 'third' }).kind, 'reserved');
});

test('frees a job left unknown before the restart', (t) => {
  const lab = makeLab(t);
  const dir = join(lab.root, 'orchestra');
  const { id } = reserve(dir, START);

  settle(dir, id, { generation: 1, state: 'unknown' });
  backdate(dir, { updated: BEFORE_START });

  assert.equal(reserve(dir, { ...START, call: 'again' }).kind, 'reserved');
});

test('frees a job written just before a quick restart once its controller is gone', (t) => {
  const lab = makeLab(t);
  const dir = join(lab.root, 'orchestra');
  const { pid } = spawnSync(process.execPath, ['--version']);

  reserve(dir, START);
  backdate(dir, { updated: JUST_BEFORE_START, pid });

  assert.equal(reserve(dir, { ...START, call: 'again' }).kind, 'reserved');
});

test('keeps a job this controller runs, whatever the clock says', (t) => {
  const lab = makeLab(t);
  const dir = join(lab.root, 'orchestra');

  reserve(dir, START);
  backdate(dir, { updated: BEFORE_START, pid: process.pid });

  assert.equal(reserve(dir, { ...START, call: 'again' }).kind, 'busy');
});

test('keeps a native job written before the restart', (t) => {
  const lab = makeLab(t);
  const dir = join(lab.root, 'orchestra');

  reserve(dir, { ...START, route: 'native' });
  backdate(dir, { updated: BEFORE_START });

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
  backdate(dir, { updated: BEFORE_START });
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
  backdate(dir, { updated: BEFORE_START });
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
