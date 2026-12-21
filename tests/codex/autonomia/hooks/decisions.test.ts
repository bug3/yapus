import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { readSessionRun } from '../../../../hooks/codex/autonomia/afk/read-session-run.ts';
import { grantRoots } from '../../../../hooks/codex/package/store-roots.ts';
import { getRunName } from '../../../../hooks/shared/afk/get-run-directory.ts';
import { appendDecisionRow } from '../../../../hooks/shared/decisions/append-decision-row.ts';
import { readDecisionRows } from '../../../../hooks/shared/decisions/read-decision-rows.ts';
import { decisionsDirectory } from '../../../../hooks/shared/store/layout/machine-store.ts';
import {
  appendRunRow,
} from '../../../../hooks/claude/autonomia/afk/record/append-run-row.ts';
import {
  readRunRows,
} from '../../../../hooks/claude/shared/afk/record/read-run-rows.ts';
import {
  answerStop, getMessage, makeHook, makePlace, type Place, readRun, record, SESSION, stateDir,
  type,
} from './helpers/make-place.ts';

const DECIDE = 'decide --subject name --choice parse --reason plan --way-back mv';

async function finishWithDecision(place: Place): Promise<string> {
  await type(place, '$autonomia:afk work');
  assert.equal(record(place, DECIDE).status, 0);
  const answer = await type(place, '$autonomia:afk off');

  assert.match(getMessage(answer), /Decision 1 in your decision record: \d{4}-\d{2}:\d+/u);

  return readRun(place).runDirectory;
}

test('shows decision ids on undo only for the session\'s own run', async (t) => {
  const first = makePlace(t);
  const second = { ...first, session: 'second-session' };
  const older = await finishWithDecision(first);

  // Restore point refs have one-second resolution across sessions.
  await delay(1000);
  const newer = await finishWithDecision(second);
  const newest = getMessage(await type(first, '$autonomia:afk undo'));

  assert.ok(newest.includes(getRunName(newer)));
  assert.doesNotMatch(newest, /\d{4}-\d{2}:\d+/u);
  assert.ok(newest.includes(join(newer, 'return.md')));

  const named = `$autonomia:afk undo ${ getRunName(older) }`;
  const other = getMessage(await type(second, named));

  assert.ok(other.includes(getRunName(older)));
  assert.doesNotMatch(other, /\d{4}-\d{2}:\d+/u);
  assert.ok(other.includes(join(older, 'return.md')));
  const own = getMessage(await type(first, named));

  assert.match(own, /Decision 1 in your decision record: \d{4}-\d{2}:1\./u);
});

test('labels the shell decision pending while it has no permanent id', async (t) => {
  const place = makePlace(t);

  await type(place, '$autonomia:afk work');
  const decided = record(place, DECIDE);

  assert.match(decided.stdout, /decision row 1.*pending/u);
  assert.doesNotMatch(decided.stdout, /\d{4}-\d{2}:\d/u);
  assert.match(record(place, 'search parse').stdout, /^Local search \(pending ids\)/u);
});

test('uses the permanent id in the report and off answer after a Stop replay', async (t) => {
  const place = makePlace(t);

  await type(place, '$autonomia:afk work');
  const run = readRun(place);

  assert.equal(record(place, DECIDE).status, 0);
  const [local] = readDecisionRows(join(run.runDirectory, 'decisions')).rows;

  assert.ok(local !== undefined);
  appendDecisionRow(decisionsDirectory(place.home), {
    kind: 'model', project: run.projectRoot, session: 'other', run: run.runId, runRow: 1,
    subject: 'file', choice: 'read', reason: 'plan', source: 'plan',
  }, local.time);
  answerStop({ ...makeHook(place, '', { hook_event_name: 'Stop' }), event: 'Stop' });
  const answer = await type(place, '$autonomia:afk off');
  const report = readFileSync(join(run.runDirectory, 'return.md'), 'utf8');

  assert.match(report, /Your decision record: \d{4}-\d{2}:2\./u);
  assert.doesNotMatch(report, /Your decision record: \d{4}-\d{2}:1\./u);
  assert.match(getMessage(answer), /Decision 1.*\d{4}-\d{2}:2/u);
});

test('labels local precedent ids pending in the report', async (t) => {
  const place = makePlace(t);

  await type(place, '$autonomia:afk work');
  const run = readRun(place);

  assert.equal(record(place, DECIDE).status, 0);
  const [local] = readDecisionRows(join(run.runDirectory, 'decisions')).rows;

  assert.ok(local !== undefined);
  appendRunRow(run.runDirectory, {
    kind: 'decision', subject: 'name', choice: 'parse', reason: 'match', wayBack: 'mv',
    source: 'precedent', precedents: [local.id], publicInterface: false,
  }, local.time);
  await type(place, '$autonomia:afk off');
  assert.match(readFileSync(join(run.runDirectory, 'return.md'), 'utf8'),
    /precedent, pending local id/u);
});

test('recovers a decision and its question on Stop when the local append failed', async (t) => {
  const place = makePlace(t);

  await type(place, '$autonomia:afk work');
  const { runDirectory } = readRun(place);

  appendRunRow(runDirectory, { kind: 'question', text: 'Which name?', options: [] },
    new Date().toISOString());
  writeFileSync(join(runDirectory, 'decisions'), 'unavailable');
  assert.equal(record(place, `${ DECIDE } --question 1`).status, 2);
  answerStop({ ...makeHook(place, '', { hook_event_name: 'Stop' }), event: 'Stop' });
  assert.partialDeepStrictEqual(readDecisionRows(decisionsDirectory(place.home)).rows,
    [{ kind: 'model', runRow: 2, choice: 'parse', question: 'Which name?' }]);
});

test('recovers a run decision on off without a local copy', async (t) => {
  const place = makePlace(t);

  await type(place, '$autonomia:afk work');
  assert.equal(record(place, DECIDE).status, 0);
  rmSync(join(readRun(place).runDirectory, 'decisions'), { recursive: true });
  await type(place, '$autonomia:afk off');
  assert.partialDeepStrictEqual(readDecisionRows(decisionsDirectory(place.home)).rows,
    [{ kind: 'model', runRow: 1, choice: 'parse' }]);
});

test('retries a pending decision before replacing the run after its writer died', async (t) => {
  const place = makePlace(t);

  await type(place, '$autonomia:afk work');
  assert.equal(record(place, DECIDE).status, 0);
  const store = decisionsDirectory(place.home);

  writeFileSync(store, 'unavailable');
  await type(place, '$autonomia:afk off');
  const refused = await type(place, '$autonomia:afk next');

  assert.match(getMessage(refused), /does not start.*decisions remain in the run/u);
  assert.equal(readSessionRun(stateDir(place), SESSION).kind, 'ended');
  rmSync(store);
  const lock = join(stateDir(place), 'sessions', SESSION, 'autonomia', 'run.lock');

  mkdirSync(lock);
  writeFileSync(join(lock, '2147483647_owner'), '');
  await type(place, '$autonomia:afk next');
  assert.equal(readDecisionRows(store).rows.length, 1);
  assert.equal(existsSync(lock), false);
});

test('copies a decision on off after the old writer abandoned its lock', async (t) => {
  const place = makePlace(t);

  await type(place, '$autonomia:afk work');
  assert.equal(record(place, DECIDE).status, 0);
  mkdirSync(join(readRun(place).runDirectory, 'decisions/write.lock'));
  await type(place, '$autonomia:afk off');
  assert.equal(readDecisionRows(decisionsDirectory(place.home)).rows.length, 1);
});

async function checkDecision(place: Place): Promise<void> {
  const directory = decisionsDirectory(place.home);

  await type(place, '$autonomia:afk work');
  const decided = record(place, DECIDE);

  assert.equal(decided.status, 0, decided.stderr);
  assert.equal(readRunRows(readRun(place).runDirectory).at(-1)?.kind, 'decision');
  assert.deepEqual(readDecisionRows(directory).rows, []);
  const hook = makeHook(place, '', { hook_event_name: 'Stop' });

  answerStop({ ...hook, event: 'Stop' });
  assert.partialDeepStrictEqual(readDecisionRows(directory).rows, [
    { kind: 'model', session: SESSION, runRow: 1, choice: 'parse' },
  ]);
  await type(place, '$autonomia:afk off');
  assert.equal(readDecisionRows(directory).rows.length, 1);
}

test('appends the local decision once from a hook without a grant', async (t) => {
  await checkDecision(makePlace(t));
});

test('keeps the shell decision local even with the decision store granted', async (t) => {
  const place = makePlace(t);

  grantRoots(place.env);
  await checkDecision(place);
});

test('ends on off and reports local decisions when the permanent store fails', async (t) => {
  const place = makePlace(t);

  await type(place, '$autonomia:afk work');

  assert.equal(record(place, DECIDE).status, 0);
  writeFileSync(decisionsDirectory(place.home), 'unavailable');
  const answer = await type(place, '$autonomia:afk off');

  assert.match(getMessage(answer), /decisions remain in the run/u);
  const report = readFileSync(join(readRun(place).runDirectory, 'return.md'), 'utf8');

  assert.match(report, /Your decision record: pending/u);
  assert.doesNotMatch(report, /Your decision record: \d/u);
  assert.equal(readSessionRun(stateDir(place), SESSION).kind, 'ended');
});
