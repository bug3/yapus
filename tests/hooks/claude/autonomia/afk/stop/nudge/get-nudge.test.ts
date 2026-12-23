import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { hashText } from '../../../../../../../hooks/shared/files/hash-text.ts';
import { readRunRows } from '../../../../../../../hooks/claude/shared/afk/record/read-run-rows.ts';
import {
  appendRunRow,
} from '../../../../../../../hooks/claude/autonomia/afk/record/append-run-row.ts';
import {
  LAUNCHES,
} from '../../../../../../../hooks/claude/shared/gates/launch/admit-launch.ts';
import {
  getAgentsPath,
  type LaunchRow,
  recordAgentRow,
} from '../../../../../../../hooks/claude/orchestra/record-agent-row.ts';
import { getSettingPath } from '../../../../../../../hooks/shared/settings/resolve-setting.ts';
import { LIMIT } from '../../../../../../../hooks/shared/settings/read-limit.ts';
import { getNudge } from '../../../../../../../hooks/claude/autonomia/afk/stop/nudge/get-nudge.ts';
import type {
  RunStop,
} from '../../../../../../../hooks/claude/autonomia/afk/stop/active/judge-stop.ts';
import {
  parseStopInput,
} from '../../../../../../../hooks/claude/autonomia/afk/stop/parse-stop-input.ts';
import type { AfkRun } from '../../../../shared/afk/helpers/make-afk-run.ts';
import { writeFinish } from '../../finish/write-finish.ts';
import { getStopInput, makeStopRun } from '../make-stop-run.ts';

const PLAN = '2026-12/topic';
const SLICES_PLAN = [
  '# Topic',
  '',
  '## Slices',
  '',
  '| Id | Intent | Files | Needs |',
  '|---|---|---|---|',
  '| S01 | a | `a.ts` | none |',
  '| S02 | b | `b.ts` | none |',
  '| S03 | c | `c.ts` | S01 |',
  '| S04 | d | `d.ts` | none |',
  '',
  '## Status',
  '',
  '| Id | State |',
  '|---|---|',
  '| S01 | open |',
  '| S04 | blocked: waits for the person |',
  '',
].join('\n');
const MASTER_PLAN = [
  '# Topic',
  '',
  '## Sub-plans',
  '',
  '| Id | Name | Waits for | Files |',
  '|---|---|---|---|',
  '| SP1 | one | none | `one/` |',
  '| SP2 | two | none | `two/` |',
  '| SP3 | three | none | `one/three.ts` |',
  '',
].join('\n');
const SLICES_REASON = 'the afk run goes on: these slices of the plan are ready and nobody builds '
  + 'them: S02. Start each now, in the background and in one message, or record with `record '
  + 'decide` why one waits; the Stop hook names each row once.';
const NONE = { kind: 'none' };

// What a due nudge gives: nothing or a block.
type Given = ReturnType<Extract<ReturnType<typeof getNudge>, { kind: 'due' }>['give']>;
const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DIRECTION = /^the afk run's direction check at \d{4}-\d{2}-\d{2}T\d{2}:\d{2}Z, every 30 minutes: /u;

test('blocks with the ready rows and writes a ready check row', (t) => {
  const run = makePlanRun(t, SLICES_PLAN, ['[deep] S01 build a']);

  assert.deepEqual(getRunNudge(run), { kind: 'block', reason: SLICES_REASON, notice: undefined });
  assert.partialDeepStrictEqual(readRunRows(run.state.runDirectory), [{
    n: 1,
    kind: 'check',
    fields: { scope: 'ready', done: [], ready: ['S02'], time: run.state.startedAt },
  }]);
});

test('writes the ready check row only when the ready block is given', (t) => {
  const run = makePlanRun(t, SLICES_PLAN, ['[deep] S01 build a']);
  const nudge = getNudge(getRunStop(run, run.state.startedAt), run.state);

  assert.ok(nudge.kind === 'due');
  assert.deepEqual(readRunRows(run.state.runDirectory), []);
  assert.deepEqual(nudge.give(), { kind: 'block', reason: SLICES_REASON, notice: undefined });
  assert.partialDeepStrictEqual(readRunRows(run.state.runDirectory), [
    { kind: 'check', fields: { scope: 'ready', ready: ['S02'] } },
  ]);
});

test('names each ready row once, and a row ready later alone', (t) => {
  const run = makePlanRun(t, SLICES_PLAN, ['[deep] S01 build a']);
  const first = getRunNudge(run);
  const again = getRunNudge(run);

  writePlan(run, SLICES_PLAN.replace('| S01 | open |', '| S01 | done: c1 |'));
  const later = getRunNudge(run);

  assert.equal(first.kind, 'block');
  assert.deepEqual(again, NONE);
  assert.ok(later.kind === 'block');
  assert.match(later.reason, /nobody builds them: S03\. /u);
  assert.partialDeepStrictEqual(readRunRows(run.state.runDirectory), [
    { kind: 'check', fields: { ready: ['S02'] } },
    { kind: 'check', fields: { done: ['S01'], ready: ['S02', 'S03'] } },
  ]);
});

test('names no row a direction check row named', (t) => {
  const run = makePlanRun(t, SLICES_PLAN, ['[deep] S01 build a']);
  const row = { n: 1, time: run.state.startedAt, kind: 'check', scope: 'direction', done: [] };

  writeFileSync(
    join(run.state.runDirectory, 'record.jsonl'),
    `${ JSON.stringify({ ...row, ready: ['S2'] }) }\n`,
  );

  assert.deepEqual(getRunNudge(run), NONE);
});

test('names the parts of a master plan by their Sub-plans ids', (t) => {
  const run = makePlanRun(t, MASTER_PLAN, ['[deep] SP1 S2 build one']);
  const nudge = getRunNudge(run);

  assert.ok(nudge.kind === 'block');
  assert.match(nudge.reason, /^the afk run goes on: these parts of the plan are ready and nobody builds them: SP2\. /u);
});

test('gives nothing when no launch is left in the budget', (t) => {
  const run = makePlanRun(t, SLICES_PLAN, ['[deep] S01 build a']);
  const limit = getSettingPath(run.dataDir, LIMIT, run.sessionId);
  const log = `${ getSettingPath(run.dataDir, LAUNCHES, run.sessionId) }.log`;

  mkdirSync(dirname(limit), { recursive: true });
  writeFileSync(limit, '1\n');
  mkdirSync(dirname(log), { recursive: true });
  writeFileSync(log, '+\n');

  assert.deepEqual(getRunNudge(run), NONE);
});

test('gives nothing when the launch limit holds no whole number', (t) => {
  const run = makePlanRun(t, SLICES_PLAN, ['[deep] S01 build a']);
  const limit = getSettingPath(run.dataDir, LIMIT, run.sessionId);

  mkdirSync(dirname(limit), { recursive: true });
  writeFileSync(limit, 'many\n');

  assert.deepEqual(getRunNudge(run), NONE);
});

test('gives nothing when no launch since the start names a plan id', (t) => {
  const run = makePlanRun(t, SLICES_PLAN, ['[standard] judge F1', 'build a']);
  const before = makePlanRun(t, SLICES_PLAN, []);

  recordAgentRow(before.dataDir, {
    ...getLaunchRow(before, '[deep] S01 build a'),
    time: new Date(Date.parse(before.state.startedAt) - HOUR_MS).toISOString(),
  });

  assert.deepEqual([getRunNudge(run), getRunNudge(before)], [NONE, NONE]);
});

test('gives nothing for a launch of another session or one the gate refused', (t) => {
  const run = makePlanRun(t, SLICES_PLAN, []);

  recordAgentRow(run.dataDir, { ...getLaunchRow(run, '[deep] S01 a'), sessionId: 'other' });
  recordAgentRow(run.dataDir, { ...getLaunchRow(run, '[deep] S01 a'), allowed: false });

  assert.deepEqual(getRunNudge(run), NONE);
});

test('gives nothing for a run with no plan', (t) => {
  const run = makeStopRun(t);

  recordAgentRow(run.dataDir, getLaunchRow(run, '[deep] S01 build a'));

  assert.deepEqual(getRunNudge(run), NONE);
});

test('gives nothing for a plan with no Slices table', (t) => {
  const run = makePlanRun(t, '# Topic\n\n## Goal\n\nNone.\n', ['[deep] S01 build a']);

  assert.deepEqual(getRunNudge(run), NONE);
});

test('gives nothing when plan.md cannot be read', (t) => {
  const run = makePlanRun(t, SLICES_PLAN, ['[deep] S01 build a']);

  replaceByDirectory(getPlanPath(run));

  assert.deepEqual(getRunNudge(run), NONE);
});

test('gives the facts with no plan rows when plan.md cannot be read, once', (t) => {
  const run = makePlanRun(t, SLICES_PLAN, ['[deep] S01 build a']);

  replaceByDirectory(getPlanPath(run));
  const nudge = getRunNudge(run, getLater(run, 30));
  const again = getRunNudge(run, getLater(run, 31));

  assert.ok(nudge.kind === 'block');
  assert.ok(nudge.reason.split('\n').some((line) =>
    /^- Plan: plan\.md could not be read: .+, so no ready work is computed\.$/u.test(line)));
  assert.deepEqual(again, NONE);
  assert.partialDeepStrictEqual(readRunRows(run.state.runDirectory), [
    { kind: 'check', fields: { scope: 'direction', done: [], ready: [] } },
  ]);
});

test('gives nothing when finish.json cannot be read', (t) => {
  const run = makePlanRun(t, SLICES_PLAN, ['[deep] S01 build a']);

  mkdirSync(join(run.state.runDirectory, 'finish.json'));

  assert.deepEqual(getRunNudge(run), NONE);
});

test('gives nothing when the agent record cannot be read', (t) => {
  const run = makePlanRun(t, SLICES_PLAN, ['[deep] S01 build a']);

  replaceByDirectory(getAgentsPath(run.dataDir));

  assert.deepEqual(getRunNudge(run), NONE);
});

test('gives nothing when the launch log cannot be read', (t) => {
  const run = makePlanRun(t, SLICES_PLAN, ['[deep] S01 build a']);

  mkdirSync(`${ getSettingPath(run.dataDir, LAUNCHES, run.sessionId) }.log`, { recursive: true });

  assert.deepEqual(getRunNudge(run), NONE);
});

test('gives nothing when record.jsonl cannot be read', (t) => {
  const run = makePlanRun(t, SLICES_PLAN, ['[deep] S01 build a']);

  mkdirSync(join(run.state.runDirectory, 'record.jsonl'));

  assert.deepEqual(getRunNudge(run), NONE);
});

test('gives nothing when the check row cannot be written', (t) => {
  const run = makePlanRun(t, SLICES_PLAN, ['[deep] S01 build a']);
  const lock = join(run.state.runDirectory, 'record.jsonl.lock');
  const old = new Date(Date.parse(run.state.startedAt) - HOUR_MS);

  // A stale lock that is a directory makes the takeover's removal throw.
  mkdirSync(lock);
  utimesSync(lock, old, old);

  assert.deepEqual(getRunNudge(run), NONE);
  assert.deepEqual(readRunRows(run.state.runDirectory), []);
});

test('gives the direction facts at the first stop 30 minutes after the start', (t) => {
  const run = makePlanRun(t, SLICES_PLAN, ['[deep] S01 build a']);
  const sooner = getRunNudge(run, getLater(run, 29));
  const due = getRunNudge(run, getLater(run, 30));
  const again = getRunNudge(run, getLater(run, 31));

  assert.deepEqual(
    [sooner, again],
    [{ kind: 'block', reason: SLICES_REASON, notice: undefined }, NONE],
  );
  assert.ok(due.kind === 'block');
  assert.match(due.reason, DIRECTION);
  assert.ok(due.reason.split('\n').includes('- Ready and not started: S02.'));
  assert.match(due.notice ?? '', /^afk direction check at .+Z: no finish check has run; 0 of 4 plan rows done; 1 ready and not started\.$/u);
  assert.partialDeepStrictEqual(readRunRows(run.state.runDirectory), [
    { n: 1, kind: 'check', fields: { scope: 'ready' } },
    {
      n: 2,
      kind: 'check',
      fields: { scope: 'direction', done: [], ready: ['S02'], time: getLater(run, 30) },
    },
  ]);
});

test('writes no row and no diff file until the direction facts are given', (t) => {
  const run = makeGoalRun(t);
  const nudge = getNudge(getRunStop(run, getLater(run, 60)), run.state);

  assert.ok(nudge.kind === 'due');
  assert.deepEqual(readRunRows(run.state.runDirectory).map(({ kind }) => kind), ['revision']);
  assert.equal(existsSync(join(run.state.runDirectory, 'judge', 'D1.diff')), false);
  assert.ok(nudge.give().kind === 'block');
  assert.deepEqual(
    readRunRows(run.state.runDirectory).map(({ kind }) => kind),
    ['revision', 'judge', 'check'],
  );
});

test('gives no direction facts at a stop sooner than 30 minutes after the start', (t) => {
  const run = makeStopRun(t);

  assert.deepEqual(getRunNudge(run, getLater(run, 29)), NONE);
  assert.deepEqual(readRunRows(run.state.runDirectory), []);
});

test('gives the companion line once before the direction answer in hybrid mode', (t) => {
  const run = makeStopRun(t);
  const dir = join(run.dataDir, 'sessions', run.sessionId, 'orchestra');
  const path = join(import.meta.dirname, '../../../../../../../hooks/claude/shared/hybrid');
  const companion = readFileSync(join(path, 'places/direction.md'), 'utf8');

  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'hybrid'), 'on\n');

  const nudge = getRunNudge(run, getLater(run, 30));

  assert.ok(nudge.kind === 'block');
  assert.equal(nudge.reason.split(companion.trimEnd()).length, 2);
  assert.ok(nudge.reason.includes(`\n${ companion }Answer with one direction row now:`));
});

test('gives the direction facts of a run with no plan', (t) => {
  const run = makeStopRun(t);
  const nudge = getRunNudge(run, getLater(run, 30));

  assert.ok(nudge.kind === 'block');
  assert.ok(nudge.reason.split('\n').includes('- Plan: none, so no ready work is computed.'));
  assert.partialDeepStrictEqual(readRunRows(run.state.runDirectory), [
    { kind: 'check', fields: { scope: 'direction', done: [], ready: [] } },
  ]);
});

test('gives the next facts 30 minutes after the last, with the last row\'s promise', (t) => {
  const run = makePlanRun(t, SLICES_PLAN, ['[deep] S01 build a']);

  getRunNudge(run, getLater(run, 40));
  appendRunRow(run.state.runDirectory, {
    kind: 'direction',
    stand: 'S01 runs',
    drift: 'none',
    next: 'start S02',
  }, getLater(run, 41));
  const sooner = getRunNudge(run, getLater(run, 69));
  const due = getRunNudge(run, getLater(run, 70));

  assert.deepEqual(sooner, NONE);
  assert.ok(due.kind === 'block');
  assert.ok(due.reason.split('\n').some((line) => /^- Your last direction row, at .+Z, promised: start S02\.$/u.test(line)));
});

test('takes the rows done at the first check as its baseline, and names later ones', (t) => {
  const run = makePlanRun(t, SLICES_PLAN.replace('| S01 | open |', '| S01 | done: c1 |'), [
    '[deep] S02 build b',
  ]);
  const first = getRunNudge(run, getLater(run, 30));

  writePlan(run, SLICES_PLAN
    .replace('| S01 | open |', '| S01 | done: c1 |\n| S02 | done: c2 |'));
  const second = getRunNudge(run, getLater(run, 60));

  assert.ok(first.kind === 'block' && second.kind === 'block');
  assert.ok(first.reason.split('\n')
    .includes('- Plan rows done so far, at the first check: S01; done in all: 1 of 4.'));
  assert.ok(second.reason.split('\n')
    .includes('- Plan rows done since the last check: S02; done in all: 2 of 4.'));
});

test('asks for no direction review at the first check, whose done rows are its baseline', (t) => {
  const run = makeGoalRun(t);
  const nudge = getRunNudge(run, getLater(run, 30));

  assert.ok(nudge.kind === 'block');
  assert.ok(nudge.reason.split('\n').includes('- Ready and not started: S02.'));
  assert.ok(!nudge.reason.includes('Direction review'));
  assert.deepEqual(readRunRows(run.state.runDirectory).map(({ kind, fields }) =>
    [kind, fields.review]), [['revision', undefined], ['check', undefined]]);
});

test('asks for a direction review an hour after the start, and again an hour later', (t) => {
  const run = makeGoalRun(t);
  const path = join(run.state.runDirectory, 'judge', 'D1.diff');

  getRunNudge(run, getLater(run, 30));
  const hour = getRunNudge(run, getLater(run, 60));
  const sooner = getRunNudge(run, getLater(run, 90));
  const later = getRunNudge(run, getLater(run, 120));

  assert.ok(hour.kind === 'block' && sooner.kind === 'block' && later.kind === 'block');
  assert.equal(hour.reason.split('\n').at(-2), '- Direction review D1, asked for hour, idle: '
    + 'launch orchestra:diff-reviewer now, in the background, with the description '
    + `"[standard] judge D1", the diff file ${ path }, the plan ${ getPlanPath(run) } and `
    + 'the acceptance criterion: The work of the run since the handover heads toward every goal '
    + 'in finish.json, and its time goes to them; REWORK names each goal no finished slice, '
    + 'landed commit or passing item moves toward, each plan row or finish item that pulls away '
    + 'from a goal, each goal that asks for the time left while the direction rows head for an '
    + 'early end, and each goal, or part of one the person named, that waits with no row saying '
    + 'when its turn comes while one part took an hour or more, by the times of the rows and the '
    + 'commits.');
  assert.ok(!sooner.reason.includes('Direction review'));
  assert.match(later.reason, /- Direction review D2, asked for hour, idle: /u);

  const hash = hashText(readFileSync(path, 'utf8'));
  const review = { id: 'D1', causes: ['hour', 'idle'] };

  // Each direction check row names the last row its check read, not the
  // judge row it wrote itself.
  assert.partialDeepStrictEqual(readRunRows(run.state.runDirectory).slice(1, 4), [
    { n: 2, kind: 'check', fields: { scope: 'direction', read: 1 } },
    { n: 3, kind: 'judge', fields: { item: 'D1', diff: path, hash } },
    { n: 4, kind: 'check', fields: { scope: 'direction', review, read: 2 } },
  ]);
  assert.match(readFileSync(path, 'utf8'), /^# Time left: 11 h 0 min of 12 h\.\n# No direction row yet\.\n# No branch of the plan moved since the handover\.\n--- \/dev\/null\n/u);
});

test('asks for a direction review at a threshold the last review did not hold', (t) => {
  const run = makeGoalRun(t);
  const { runDirectory } = run.state;

  appendRunRow(
    runDirectory,
    { kind: 'revision', hash: 'h1', reason: 'r', list: '{}' },
    getLater(run, 5),
  );
  const revised = getRunNudge(run, getLater(run, 30));

  appendRunRow(runDirectory, {
    kind: 'verdict',
    item: 'D1',
    verdict: 'REWORK',
    hash: 'h',
    agentId: 'a1',
  }, getLater(run, 40));
  const idle = getRunNudge(run, getLater(run, 60));

  assert.ok(revised.kind === 'block' && idle.kind === 'block');
  assert.match(revised.reason, /- Direction review D1, asked for revised: /u);
  assert.equal(
    idle.reason.split('\n')[1],
    '- Direction review D1: REWORK; answer it in your row.',
  );
  assert.match(idle.reason, /- Direction review D2, asked for idle: /u);
});

test('counts no direction review whose check row was not written', (t) => {
  const run = makeGoalRun(t);
  const path = join(run.state.runDirectory, 'judge', 'D1.diff');

  getRunNudge(run, getLater(run, 30));
  // The judge row of a review whose check row then failed.
  appendRunRow(
    run.state.runDirectory,
    { kind: 'judge', item: 'D1', diff: path, hash: 'h' },
    getLater(run, 60),
  );
  const nudge = getRunNudge(run, getLater(run, 61));

  assert.ok(nudge.kind === 'block');
  assert.match(nudge.reason, /- Direction review D1, asked for hour, idle: /u);
});

test('gives the direction facts and asks for no review with no launch left', (t) => {
  const run = makeGoalRun(t);
  const limit = getSettingPath(run.dataDir, LIMIT, run.sessionId);
  const log = `${ getSettingPath(run.dataDir, LAUNCHES, run.sessionId) }.log`;

  mkdirSync(dirname(limit), { recursive: true });
  writeFileSync(limit, '1\n');
  mkdirSync(dirname(log), { recursive: true });
  writeFileSync(log, '+\n');
  const nudge = getRunNudge(run, getLater(run, 60));

  assert.ok(nudge.kind === 'block');
  assert.ok(!nudge.reason.includes('Direction review'));
  assert.ok(!readRunRows(run.state.runDirectory).some(({ kind }) => kind === 'judge'));
});

test('gives the direction facts and asks for no review when finish.json names no goal', (t) => {
  const run = makePlanRun(t, SLICES_PLAN, ['[deep] S01 build a']);

  writeFinish(run, { goals: [], items: [], fences: [] });
  const nudge = getRunNudge(run, getLater(run, 60));

  assert.ok(nudge.kind === 'block');
  assert.ok(!nudge.reason.includes('Direction review'));
  assert.ok(!readRunRows(run.state.runDirectory).some(({ kind }) => kind === 'judge'));
});

test('asks for a direction review by the goals revision 0 keeps, not the file', (t) => {
  const kept = makePlanRun(t, SLICES_PLAN, ['[deep] S01 build a']);
  const none = makePlanRun(t, SLICES_PLAN, ['[deep] S01 build a']);

  writeKeptList(kept, [{ id: 'G1', text: 'the help names the new option' }], []);
  writeKeptList(none, [], [{ id: 'G1', text: 'the help names the new option' }]);
  const asked = getRunNudge(kept, getLater(kept, 60));
  const unasked = getRunNudge(none, getLater(none, 60));

  assert.ok(asked.kind === 'block' && unasked.kind === 'block');
  assert.match(asked.reason, /- Direction review D1, asked for hour: /u);
  assert.ok(!unasked.reason.includes('Direction review'));
});

test('gives the direction facts and asks for no review when finish.json cannot be read', (t) => {
  const run = makePlanRun(t, SLICES_PLAN, ['[deep] S01 build a']);
  const nudge = getRunNudge(run, getLater(run, 60));

  assert.ok(nudge.kind === 'block');
  assert.ok(!nudge.reason.includes('Direction review'));
  assert.ok(!readRunRows(run.state.runDirectory).some(({ kind }) => kind === 'judge'));
});

test('gives the facts with no review when its diff file cannot be written, once', (t) => {
  const run = makeGoalRun(t);

  writeFileSync(join(run.state.runDirectory, 'judge'), 'not a directory\n');
  const nudge = getRunNudge(run, getLater(run, 60));
  const again = getRunNudge(run, getLater(run, 61));

  assert.ok(nudge.kind === 'block');
  assert.ok(nudge.reason.split('\n')
    .some((line) => /^- Direction review: could not be asked: .+\.$/u.test(line)));
  assert.ok(!nudge.reason.includes('launch orchestra:diff-reviewer'));
  assert.deepEqual(again, NONE);
  assert.partialDeepStrictEqual(
    readRunRows(run.state.runDirectory).map(({ kind, fields }) => ({ kind, fields })),
    [{ kind: 'revision' }, { kind: 'check', fields: { scope: 'direction' } }],
  );
  assert.equal(readRunRows(run.state.runDirectory)[1]?.fields.review, undefined);
});

test('counts top-level launches alone in the direction facts', (t) => {
  const run = makePlanRun(t, SLICES_PLAN, ['[deep] S01 build a', '[deep] S02 build b']);

  recordAgentRow(run.dataDir, { ...getLaunchRow(run, 'nested'), callerId: 'agent-1' });
  recordAgentRow(run.dataDir, {
    ...getLaunchRow(run, '[deep] review'),
    subject: 'orchestra:plan-reviewer',
    callerId: 'agent-2',
  });
  const nudge = getRunNudge(run, getLater(run, 30));

  assert.ok(nudge.kind === 'block');
  assert.ok(nudge.reason.split('\n')
    .includes('- Launches since the last check: 2 for building, 0 plan reviews.'));
});

test('names no ready row the direction facts named', (t) => {
  const run = makePlanRun(t, SLICES_PLAN, ['[deep] S01 build a']);

  getRunNudge(run, getLater(run, 30));

  assert.deepEqual(getRunNudge(run, getLater(run, 31)), NONE);
});

test('gives nothing when the facts are due and finish-results.json cannot be read', (t) => {
  const run = makePlanRun(t, SLICES_PLAN, ['[deep] S01 build a']);

  mkdirSync(join(run.state.runDirectory, 'finish-results.json'));

  assert.deepEqual(getRunNudge(run, getLater(run, 30)), NONE);
  assert.deepEqual(readRunRows(run.state.runDirectory), []);
});

test('gives nothing when the facts are due and the check row cannot be written', (t) => {
  const run = makeStopRun(t);
  const lock = join(run.state.runDirectory, 'record.jsonl.lock');
  const old = new Date(Date.parse(run.state.startedAt) - HOUR_MS);

  mkdirSync(lock);
  utimesSync(lock, old, old);

  assert.deepEqual(getRunNudge(run, getLater(run, 30)), NONE);
});

// An active run bound to a plan of the text, with a launch of the run's
// session at its start for each description.
function makePlanRun(t: TestContext, planText: string, descriptions: readonly string[]): AfkRun {
  const run = makeStopRun(t, { state: { plan: PLAN, planSource: 'prompt-log' } });

  writePlan(run, planText);

  for (const description of descriptions) {
    recordAgentRow(run.dataDir, getLaunchRow(run, description));
  }

  return run;
}

// A run of makePlanRun on SLICES_PLAN whose S01 a launch names, with a
// finish.json that names a goal and its revision 0.
function makeGoalRun(t: TestContext): AfkRun {
  const run = makePlanRun(t, SLICES_PLAN, ['[deep] S01 build a']);

  writeFinish(run, {
    goals: [{ id: 'G1', text: 'the help names the new option' }],
    items: [{ id: 'F1', text: 'passes', check: { kind: 'command', command: 'true' } }],
    fences: [],
  });

  return run;
}

// A revision 0 that keeps a list with the kept goals, then a finish.json
// edited with no revision to hold the edited goals.
function writeKeptList(
  run: AfkRun,
  kept: readonly object[],
  edited: readonly object[],
): void {
  const { runDirectory, startedAt } = run.state;
  const items = [{ id: 'F1', text: 'passes', check: { kind: 'command', command: 'true' } }];
  const list = JSON.stringify({ goals: kept, items, fences: [] });

  appendRunRow(runDirectory, {
    kind: 'revision',
    hash: hashText(list),
    reason: 'the finish list at the handover',
    list,
  }, startedAt);
  writeFileSync(
    join(runDirectory, 'finish.json'),
    JSON.stringify({ goals: edited, items, fences: [] }),
  );
}

function getPlanPath(run: AfkRun): string {
  return join(run.projectRoot, '.yapus', 'plans', PLAN, 'plan.md');
}

function writePlan(run: AfkRun, planText: string): void {
  const path = getPlanPath(run);

  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, planText);
}

// Puts a directory where the file was, so its read throws EISDIR.
function replaceByDirectory(path: string): void {
  rmSync(path);
  mkdirSync(path);
}

function getLaunchRow(run: AfkRun, description: string): LaunchRow {
  return {
    time: run.state.startedAt,
    hook: 'launch',
    sessionId: run.sessionId,
    subject: 'orchestra:finisher',
    allowed: true,
    reason: '',
    description,
    toolUseId: 'toolu_1',
    promptId: undefined,
    model: undefined,
    effort: undefined,
    callerId: undefined,
  };
}

// The ISO time the minutes after the run's start.
function getLater(run: AfkRun, minutes: number): string {
  return new Date(Date.parse(run.state.startedAt) + minutes * MINUTE_MS).toISOString();
}

// The nudge at a Stop of the run at the time, at its start by default, its
// due block given.
function getRunNudge(run: AfkRun, time = run.state.startedAt): Given {
  const nudge = getNudge(getRunStop(run, time), run.state);

  return nudge.kind === 'due' ? nudge.give() : nudge;
}

// A Stop of the run at the time.
function getRunStop(run: AfkRun, time: string): RunStop {
  const { stdinText, env } = getStopInput(run, time);
  const stop = parseStopInput(stdinText);

  assert.ok(stop !== undefined);

  return {
    stop,
    target: { dataDir: run.dataDir, sessionId: run.sessionId },
    pluginDataDir: run.pluginDataDir,
    env,
    time,
  };
}
