import assert from 'node:assert/strict';
import { mkdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { readRunRows } from '../../../../../../../hooks/claude/shared/afk/record/read-run-rows.ts';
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
const HOUR_MS = 60 * 60 * 1000;

test('blocks with the ready rows and writes a ready check row', (t) => {
  const run = makePlanRun(t, SLICES_PLAN, ['[deep] S01 build a']);

  assert.deepEqual(getRunNudge(run), { kind: 'block', reason: SLICES_REASON, notice: undefined });
  assert.partialDeepStrictEqual(readRunRows(run.state.runDirectory), [{
    n: 1,
    kind: 'check',
    fields: { scope: 'ready', done: [], ready: ['S02'], time: run.state.startedAt },
  }]);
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

// The nudge at a Stop of the run at its start.
function getRunNudge(run: AfkRun): ReturnType<typeof getNudge> {
  const { stdinText, env } = getStopInput(run, run.state.startedAt);
  const stop = parseStopInput(stdinText);

  assert.ok(stop !== undefined);

  const runStop: RunStop = {
    stop,
    target: { dataDir: run.dataDir, sessionId: run.sessionId },
    pluginDataDir: run.pluginDataDir,
    env,
    time: run.state.startedAt,
  };

  return getNudge(runStop, run.state);
}
