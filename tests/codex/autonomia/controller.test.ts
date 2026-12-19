import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { getRunConflict } from '../../../hooks/claude/autonomia/afk/command/get-run-conflict.ts';
import {
  type Handover, type Host, observedHost,
} from '../../../hooks/codex/autonomia/guard/check-host.ts';
import { decision } from '../../../hooks/codex/autonomia/guard/decision.ts';
import { writeTarget } from '../../../hooks/codex/autonomia/guard/write-target.ts';
import { beginRun } from '../../../hooks/codex/autonomia/run/begin-run.ts';
import { checkCommand } from '../../../hooks/codex/autonomia/run/check-command.ts';
import { loadState } from '../../../hooks/codex/autonomia/run/load-state.ts';
import { transition } from '../../../hooks/codex/autonomia/run/transition.ts';
import { location } from '../../../hooks/codex/autonomia/undo/location.ts';
import { undo } from '../../../hooks/codex/autonomia/undo/undo.ts';
import { hashText } from '../../../hooks/shared/files/hash-text.ts';
import { writeRecord } from '../../../hooks/shared/files/write-record.ts';
import { runGit } from '../../helpers/run-git.ts';
import { BEFORE, makeLab } from '../fixtures/make-lab.ts';

const HANDOVER: Handover = {
  hours: 12, apiSteps: 0, goal: 'Check the fixture', fences: ['other'], backups: [],
  checks: [{ id: 'F1', command: [process.execPath, '--version'] }], review: false,
};

function fixture(t: TestContext) {
  const lab = makeLab(t);
  const target = { cwd: lab.cwd, env: lab.env, id: 'run' };
  const host: Host = {
    root: lab.cwd, planMode: false, network: 'blocked', writes: 'bounded', billing: 'included',
    children: 'supervised', paths: ['src/words.ts'],
  };
  const where = location(target);

  return { lab, target, host, where };
}

test('unverified permissions, plan mode, billing and excessive checks create no restore point',
  (t) => {
    const { target, host, where } = fixture(t);

    assert.throws(() => beginRun(target, observedHost(target.cwd), HANDOVER), /permissions/);
    assert.throws(() => beginRun(target, { ...host, planMode: true }, HANDOVER), /permissions/);
    assert.throws(() => beginRun(target, { ...host, billing: 'unknown' }, HANDOVER), /Billing/);
    assert.throws(() => beginRun(target, host, { ...HANDOVER, apiSteps: 1 }), /Billing/);
    assert.throws(() => beginRun(target, host, {
      ...HANDOVER, checks: [{ id: 'F1', seconds: 1801, command: ['test'] }],
    }), /checks/);
    assert.throws(() => beginRun(target, host, {
      ...HANDOVER, checks: [
        { id: 'F1', seconds: 1800, command: ['test'] }, { id: 'F2', command: ['test'] },
      ],
    }), /checks/);
    assert.equal(existsSync(where.directory), false);
    assert.equal(runGit(['for-each-ref', 'refs/yapus'], target.cwd), '');
    assert.equal(runGit(['status', '--porcelain'], target.cwd), '');
  });

test('a bounded writer, the actual check command and a matching tree can finish', async (t) => {
  const { target, host, where } = fixture(t);
  const source = join(target.cwd, 'src/words.ts');
  const change = { path: 'src/words.ts', before: hashText(BEFORE), content: 'updated\n' };

  beginRun(target, host, HANDOVER);
  assert.throws(() => {
    writeTarget(target, { ...change, path: '../outside' });
  }, /Blocked/);
  writeTarget(target, change);
  assert.equal(readFileSync(source, 'utf8'), 'updated\n');
  assert.throws(() => {
    writeTarget(target, change);
  }, /stale/);
  assert.throws(() => transition(target, { kind: 'finish' }), /Not finished/);
  await checkCommand(target, 'F1', new AbortController().signal);
  const state = transition(target, { kind: 'finish' });

  assert.equal(state.phase, 'finished');
  assert.equal(state.results[0]?.exit, 0);
  assert.match(readFileSync(join(where.directory, 'return.md'), 'utf8'), /F1 exit 0/);
  assert.throws(() => {
    writeTarget(target, change);
  });
  undo(target);
  assert.equal(readFileSync(source, 'utf8'), BEFORE);
});

test('a stale tree, missing independent review or a human question never passes', async (t) => {
  const { target, host } = fixture(t);

  beginRun(target, host, { ...HANDOVER, review: true });
  await checkCommand(target, 'F1', new AbortController().signal);
  assert.throws(() => transition(target, { kind: 'finish' }), /Not finished/);
  const current = loadState(location(target));

  writeFileSync(join(target.cwd, 'src/words.ts'), 'human');
  assert.throws(() => transition(target, { kind: 'review',
    verdict: 'APPROVE', stamp: current.stamp }), /Stale/);
  transition(target, { kind: 'question' });
  assert.throws(() => transition(target, { kind: 'finish' }));
  assert.equal(transition(target, { kind: 'off' }).phase, 'cancelled');
});

test('a hanging command times out, closes children and leaves a failure report', async (t) => {
  const { target, host, where } = fixture(t);

  beginRun(target, host, { ...HANDOVER, checks: [{
    id: 'F1', seconds: 1, command: [process.execPath, '-e', 'setInterval(() => {}, 10000)'],
  }] });
  await checkCommand(target, 'F1', new AbortController().signal);

  assert.equal(loadState(where).phase, 'failed');
  assert.deepEqual(loadState(where).processes, []);
  assert.match(readFileSync(join(where.directory, 'return.md'), 'utf8'), /timeout/);
});

test('both clients refuse the other worktree and a pending writer blocks undo', (t) => {
  const { target, host, lab } = fixture(t);
  const other = join(lab.root, 'other');

  runGit(['worktree', 'add', '-qb', 'feat/linked', other], lab.cwd);
  beginRun(target, host, HANDOVER);
  assert.throws(() => undo(target), /Active/);
  assert.throws(() => beginRun({ ...target, cwd: other }, { ...host, root: other }, HANDOVER),
    /Active/);
  assert.match(getRunConflict({ dataDir: lab.root, sessionId: 'other' }, other,
    { env: lab.env, time: new Date().toISOString() }) ?? '', /Codex AFK/);
  transition(target, { kind: 'process', pid: process.pid, running: true });
  transition(target, { kind: 'interrupt' });
  assert.throws(() => undo(target), /Active/);
});

test('Codex refuses a live Claude checkout even through a custom configuration', (t) => {
  const { lab, target, host } = fixture(t);
  const sessions = join(lab.root, 'claude/.yapus/state/inline/sessions');

  mkdirSync(sessions, { recursive: true });
  writeRecord(join(sessions, 'old_afk.json'), { workRoot: lab.cwd });
  assert.throws(() => beginRun(target, host, HANDOVER), /Claude AFK/);
});

test('Codex refuses a live Claude run named with a second underscore or with no id', (t) => {
  for (const name of ['old_x_afk.json', '_afk.json']) {
    const { lab, target, host } = fixture(t);
    const sessions = join(lab.root, 'claude/.yapus/state/inline/sessions');

    mkdirSync(sessions, { recursive: true });
    writeRecord(join(sessions, name), { workRoot: lab.cwd });
    assert.throws(() => beginRun(target, host, HANDOVER), /Claude AFK/, name);
  }
});

test('resolves decisions in guard, person, agreement, plan, precedent and model order', () => {
  const facts = { outside: false, needsPerson: false, recommendation: 'local' };

  assert.equal(decision({ ...facts, outside: true, needsPerson: true }).source, 'guard');
  assert.equal(decision({ ...facts, needsPerson: true, agreement: 'a' }).source, 'person');
  assert.equal(decision({ ...facts, agreement: 'a', plan: 'b' }).source, 'agreement');
  assert.equal(decision({ ...facts, plan: 'a', precedent: 'b' }).source, 'plan');
  assert.equal(decision({ ...facts, precedent: 'a' }).source, 'precedent');
  assert.equal(decision(facts).source, 'model');
});

test('a lost controller and a stopped run cannot turn into success', (t) => {
  const { target, host, where } = fixture(t);

  beginRun(target, host, HANDOVER);
  transition(target, { kind: 'note', source: 'model', text: 'Tentative choice' });
  assert.equal(transition(target, { kind: 'lost' }).phase, 'lost');
  assert.throws(() => transition(target, { kind: 'finish' }));
  assert.match(readFileSync(join(where.directory, 'return.md'), 'utf8'), /Tentative choice/);
});

test('an interrupted check stops its own process group before undo', async (t) => {
  const { target, host, where } = fixture(t);

  beginRun(target, host, { ...HANDOVER, checks: [{
    id: 'F1', command: [process.execPath, '-e', 'setInterval(() => {}, 10000)'],
  }] });
  const controller = new AbortController();
  const running = checkCommand(target, 'F1', controller.signal);

  controller.abort();
  await running;
  assert.equal(loadState(where).phase, 'cancelled');
  assert.deepEqual(loadState(where).processes, []);
  undo(target);
});

test('a failed command, an elapsed deadline and no progress are distinct from done', async (t) => {
  const { target, host, where } = fixture(t);

  beginRun(target, host, { ...HANDOVER, checks: [{
    id: 'F1', command: [process.execPath, '-e', 'process.exitCode = 7'],
  }] });
  await checkCommand(target, 'F1', new AbortController().signal);
  assert.equal(loadState(where).results[0]?.exit, 7);
  assert.throws(() => transition(target, { kind: 'finish' }));
  assert.equal(transition(target, { kind: 'unchanged' }).phase, 'held');
  const later = { ...target, id: 'late' };

  const next = beginRun(later, host, { ...HANDOVER, hours: 0.01 });
  const laterPath = join(location(later).directory, 'run.json');

  writeRecord(laterPath, { ...next, deadline: Date.now() - 1 });
  assert.equal(transition(later, { kind: 'finish' }).phase, 'expired');
});
