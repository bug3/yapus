import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { FinishList } from '../../../../../../../hooks/shared/afk/finish-limits.ts';
import { hashText } from '../../../../../../../hooks/shared/files/hash-text.ts';
import {
  getRestorePointRef,
} from '../../../../../../../hooks/claude/autonomia/afk/restore-point/get-restore-point-ref.ts';
import {
  type DirectionDiffInput,
  writeDirectionDiff,
} from '../../../../../../../hooks/claude/autonomia/afk/stop/nudge/write-direction-diff.ts';
import { runGit } from '../../../../../../helpers/run-git.ts';
import type { AfkRun } from '../../../../shared/afk/helpers/make-afk-run.ts';
import { makeStopRun } from '../make-stop-run.ts';

const GOALS = [{ id: 'G1', text: 'the help names the new option' }];
const START_LIST: FinishList = {
  goals: GOALS,
  items: [{
    id: 'F1',
    text: 'help',
    check: { kind: 'command', command: 'true', limitSeconds: 9 },
  }],
  fences: [],
};
// A bound plan with a Slices table and no Sub-plans table.
const SINGLE_PLAN = {
  plan: '2026-12/topic',
  criteria: [],
  text: [
    '# Topic',
    '',
    '## Slices',
    '',
    '| Id | Intent | Needs |',
    '|---|---|---|',
    '| S01 | a | none |',
    '| S02 | b | none |',
    '',
  ].join('\n'),
};
const NOW_LIST: FinishList = {
  ...START_LIST,
  items: [{
    id: 'F1',
    text: 'help',
    check: { kind: 'command', command: 'exit 0', limitSeconds: 9 },
  }],
};

test('writes the plan\'s moved branches as comments, then finish.json from revision 0', (t) => {
  const run = makeStopRun(t);
  const root = run.projectRoot;
  const handover = git(root, ['rev-parse', '--short', 'HEAD']);

  git(root, ['switch', '--quiet', '-c', 'feat/x']);
  const first = commit(run, 'a.txt', 'feat: add a');

  git(root, ['switch', '--quiet', '-c', 'feat/x-s02']);
  const second = commit(run, 'b.txt', 'feat: add b');

  git(root, ['switch', '--quiet', '-c', 'other']);
  commit(run, 'c.txt', 'feat: add c');
  // Another work's branch, named as the plan's branch and no row of it.
  git(root, ['switch', '--quiet', '-c', 'feat/x-export', handover]);
  commit(run, 'e.txt', 'feat: add e');
  git(root, ['switch', '--quiet', 'feat/x']);
  const written = writeDiff(run, { list: { ...NOW_LIST, branch: 'feat/x' }, plan: SINGLE_PLAN });
  const text = readFileSync(written.path, 'utf8');
  const lines = text.split('\n');

  assert.equal(written.path, join(run.state.runDirectory, 'judge', 'D1.diff'));
  assert.equal(written.hash, hashText(text));
  assert.deepEqual(
    lines.slice(2, 4),
    [`# feat/x, since ${ handover }:`, `# ${ first } feat: add a`],
  );
  assert.ok(lines.includes(`# feat/x-s02, since ${ handover }:`));
  assert.ok(lines.includes(`# ${ second } feat: add b`));
  assert.ok(lines.includes('#  b.txt | 1 +'));
  assert.ok(lines.includes('#  2 files changed, 2 insertions(+)'));
  assert.ok(!text.includes('add c'));
  assert.ok(!text.includes('feat/x-export'));
  assert.ok(text.includes('--- a/finish.json\n+++ b/finish.json\n'));
  assert.ok(lines.includes('   "goals": ['));
  assert.ok(lines.includes('       "text": "the help names the new option"'));
  assert.ok(lines.includes('-        "command": "true",'));
  assert.ok(lines.includes('+        "command": "exit 0",'));
});

test('reads the branches of a master plan\'s Sub-plans rows', (t) => {
  const run = makeStopRun(t);
  const root = run.projectRoot;
  const planText = [
    '## Sub-plans',
    '',
    '| Id | Name | Branch |',
    '|---|---|---|',
    '| SP1 | one | `feat/one` |',
    '| SP2 | two | feat/two, cut later |',
    '',
  ].join('\n');

  git(root, ['switch', '--quiet', '-c', 'feat/two']);
  const two = commit(run, 'two.txt', 'feat: add two');

  git(root, ['switch', '--quiet', '-']);
  const plan = { plan: '2026-12/topic', criteria: [], text: planText };
  const text = readFileSync(writeDiff(run, { plan }).path, 'utf8');

  assert.ok(text.split('\n').includes(`# ${ two } feat: add two`));
  assert.ok(!text.includes('feat/one'));
});

test('counts the named branch elsewhere from its copy at the handover', (t) => {
  const run = makeStopRun(t);
  const root = run.projectRoot;

  git(root, ['switch', '--quiet', '-c', 'feat/x']);
  commit(run, 'a.txt', 'feat: before the handover');
  // The copy a restore point makes of a branch that stands at the handover.
  git(root, ['update-ref', `${ getRestorePointRef(run.state.runId) }/heads/feat/x`, 'HEAD']);
  const copy = git(root, ['rev-parse', '--short', 'HEAD']);
  const after = commit(run, 'b.txt', 'feat: after the handover');

  git(root, ['switch', '--quiet', '-']);
  const written = writeDiff(run, { list: { ...NOW_LIST, branch: 'feat/x' } });
  const text = readFileSync(written.path, 'utf8');

  assert.deepEqual(
    text.split('\n').slice(2, 4),
    [`# feat/x, since ${ copy }:`, `# ${ after } feat: after the handover`],
  );
  assert.ok(!text.includes('before the handover'));
});

test('reads the work root\'s branch beside the branch finish.json names elsewhere', (t) => {
  const run = makeStopRun(t);
  const root = run.projectRoot;
  const handover = git(root, ['rev-parse', '--short', 'HEAD']);

  git(root, ['switch', '--quiet', '-c', 'feat/x']);
  const landed = commit(run, 'a.txt', 'feat: add a');

  git(root, ['switch', '--quiet', '-c', 'wip', handover]);
  const own = commit(run, 'w.txt', 'feat: add w');
  const lines = readFileSync(
    writeDiff(run, { list: { ...NOW_LIST, branch: 'feat/x' }, plan: SINGLE_PLAN }).path,
    'utf8',
  ).split('\n');

  assert.deepEqual(
    lines.slice(2, 4),
    [`# feat/x, since ${ handover }:`, `# ${ landed } feat: add a`],
  );
  assert.ok(lines.includes(`# wip, since ${ handover }:`));
  assert.ok(lines.includes(`# ${ own } feat: add w`));
});

test('reads the work root\'s branch beside the named branch elsewhere with no plan bound', (t) => {
  const run = makeStopRun(t);
  const root = run.projectRoot;
  const handover = git(root, ['rev-parse', '--short', 'HEAD']);

  git(root, ['switch', '--quiet', '-c', 'feat/x']);
  commit(run, 'a.txt', 'feat: add a');
  git(root, ['switch', '--quiet', '-c', 'wip', handover]);
  const own = commit(run, 'w.txt', 'feat: add w');
  const lines = readFileSync(
    writeDiff(run, { list: { ...NOW_LIST, branch: 'feat/x' } }).path,
    'utf8',
  ).split('\n');

  assert.ok(lines.includes(`# wip, since ${ handover }:`));
  assert.ok(lines.includes(`# ${ own } feat: add w`));
});

test('counts a branch the work root switched to from its copy at the handover', (t) => {
  const run = makeStopRun(t);
  const root = run.projectRoot;

  git(root, ['switch', '--quiet', '-c', 'feat/x']);
  commit(run, 'a.txt', 'feat: before the handover');
  // The copy a restore point makes of a branch that stands at the handover.
  git(root, ['update-ref', `${ getRestorePointRef(run.state.runId) }/heads/feat/x`, 'HEAD']);
  const copy = git(root, ['rev-parse', '--short', 'HEAD']);
  const after = commit(run, 'b.txt', 'feat: after the handover');
  const text = readFileSync(writeDiff(run).path, 'utf8');

  assert.deepEqual(
    text.split('\n').slice(2, 4),
    [`# feat/x, since ${ copy }:`, `# ${ after } feat: after the handover`],
  );
  assert.ok(!text.includes('before the handover'));
});

test('reads every moved branch with no branch named and the work root on a default', (t) => {
  const run = makeStopRun(t);
  const root = run.projectRoot;
  const handover = git(root, ['rev-parse', '--short', 'HEAD']);

  git(root, ['switch', '--quiet', '-c', 'feat/y']);
  const landed = commit(run, 'y.txt', 'feat: add y');

  git(root, ['switch', '--quiet', '-']);
  const lines = readFileSync(writeDiff(run, { plan: SINGLE_PLAN }).path, 'utf8').split('\n');

  assert.deepEqual(
    lines.slice(2, 4),
    [`# feat/y, since ${ handover }:`, `# ${ landed } feat: add y`],
  );
});

test('reads the work root\'s branch alone with no plan and no branch named', (t) => {
  const run = makeStopRun(t);
  const root = run.projectRoot;
  const start = git(root, ['branch', '--show-current']);
  const handover = git(root, ['rev-parse', '--short', 'HEAD']);

  git(root, ['switch', '--quiet', '-c', 'feat/y']);
  commit(run, 'y.txt', 'feat: add y');
  // A branch named as the work root's followed by "-", which a plan's run reads.
  git(root, ['branch', `${ start }-s02`]);
  git(root, ['switch', '--quiet', start]);
  const own = commit(run, 'w.txt', 'feat: add w');
  const text = readFileSync(writeDiff(run).path, 'utf8');

  assert.deepEqual(
    text.split('\n').slice(2, 4),
    [`# ${ start }, since ${ handover }:`, `# ${ own } feat: add w`],
  );
  assert.ok(!text.includes('add y'));
  assert.ok(!text.includes(`${ start }-s02`));
});

test('says no branch moved, and diffs finish.json from nothing with no revision text', (t) => {
  const run = makeStopRun(t);
  const text = readFileSync(writeDiff(run, { start: undefined }).path, 'utf8');

  assert.deepEqual(text.split('\n').slice(0, 5), [
    '# Time left: 12 h 0 min of 12 h.',
    '# No direction row yet.',
    '# No branch of the plan moved since the handover.',
    '--- /dev/null',
    '+++ b/finish.json',
  ]);
});

test('opens with the time left and what each direction row says the time went to', (t) => {
  const run = makeStopRun(t);
  const startedAt = '2026-12-20T00:00:00.000Z';
  const state = { ...run.state, startedAt, deadline: '2026-12-20T08:00:00.000Z' };
  const early = { time: '2026-12-20T01:15:00.000Z', drift: 'none', next: 'end\nthe run' };
  const late = { ...early, time: '2026-12-20T02:19:00.000Z', spent: 'G8: 64, all on undo' };
  const rows = [
    { n: 1, kind: 'direction', fields: early },
    { n: 2, kind: 'check', fields: early },
    { n: 3, kind: 'direction', fields: late },
  ];
  const time = '2026-12-20T03:27:00.000Z';
  const text = readFileSync(writeDiff(run, { state, rows, time }).path, 'utf8');

  assert.deepEqual(text.split('\n').slice(0, 3), [
    '# Time left: 4 h 33 min of 8 h.',
    '# Direction row at 2026-12-20T01:15:00.000Z: spent: not told; drift: none; next: end the run',
    '# Direction row at 2026-12-20T02:19:00.000Z: spent: G8: 64, all on undo; drift: none; '
      + 'next: end the run',
  ]);
});

// Writes the direction diff D1 of the run, finish.json as NOW_LIST and
// revision 0 as START_LIST unless the input says otherwise.
function writeDiff(
  run: AfkRun,
  input: Partial<DirectionDiffInput> = {},
): ReturnType<typeof writeDirectionDiff> {
  const list = input.list ?? NOW_LIST;

  return writeDirectionDiff('D1', {
    state: run.state,
    list,
    text: `${ JSON.stringify(list, undefined, 2) }\n`,
    start: `${ JSON.stringify(START_LIST, undefined, 2) }\n`,
    plan: undefined,
    rows: [],
    time: run.state.startedAt,
    ...input,
  }, process.env);
}

// Commits a new file of that name with the subject, and gives the commit's
// short hash and its time in UTC.
function commit(run: AfkRun, name: string, subject: string): string {
  writeFileSync(join(run.projectRoot, name), `${ name }\n`);
  git(run.projectRoot, ['add', name]);
  git(run.projectRoot, ['commit', '--quiet', '--message', subject]);

  const [hash = '', time = ''] = git(run.projectRoot, ['log', '-1', '--format=%h %cI']).split(' ');

  return `${ hash } ${ new Date(time).toISOString().replace('.000Z', 'Z') }`;
}

function git(root: string, args: readonly string[]): string {
  return runGit(args, root).trim();
}
