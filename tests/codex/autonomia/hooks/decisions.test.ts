import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { readSessionRun } from '../../../../hooks/codex/autonomia/afk/read-session-run.ts';
import { toCodexWords } from '../../../../hooks/codex/autonomia/afk/to-codex-words.ts';
import { grantRoots } from '../../../../hooks/codex/package/store-roots.ts';
import { getRunName } from '../../../../hooks/shared/afk/get-run-directory.ts';
import { appendDecisionRow } from '../../../../hooks/shared/decisions/append-decision-row.ts';
import { readDecisionRows } from '../../../../hooks/shared/decisions/read-decision-rows.ts';
import { decisionsDirectory } from '../../../../hooks/shared/store/layout/machine-store.ts';
import {
  appendRunRow,
} from '../../../../hooks/claude/autonomia/afk/record/append-run-row.ts';
import {
  writeRunState,
} from '../../../../hooks/claude/autonomia/afk/state/write-run-state.ts';
import {
  readRunRows,
} from '../../../../hooks/claude/shared/afk/record/read-run-rows.ts';
import { getRunState } from '../../../hooks/claude/shared/afk/helpers/make-afk-run.ts';
import {
  answerStop, DECIDE, getMessage, HOUR_MS, makeHook, makePlace, readRun, record, SESSION, stateDir,
  type,
} from './helpers/make-place.ts';

// The session's own run stands as its files alone, an hour before the run of
// the other session, whose restore point its one-second ids stay apart from.
test('points an undo of another session\'s run to its report with no decision ids', async (t) => {
  const place = makePlace(t);
  const other = { ...place, session: 'other-session' };
  const startedAt = new Date(Date.now() - HOUR_MS).toISOString();
  const own = getRunState(place.repo, SESSION, startedAt);

  mkdirSync(own.runDirectory, { recursive: true });
  appendRunRow(own.runDirectory, {
    kind: 'decision', subject: 'name', choice: 'parse', reason: 'plan', wayBack: 'mv',
    source: 'plan', publicInterface: false,
  }, startedAt);
  writeRunState(stateDir(place), SESSION, { ...own, endedAt: startedAt, endReason: 'off' });
  await type(other, '$autonomia:afk work');
  await type(other, '$autonomia:afk off');

  const { runDirectory } = readRun(other);
  const answer = getMessage(await type(place, '$autonomia:afk undo'));

  assert.equal(readDecisionRows(decisionsDirectory(place.home)).rows.length, 1);
  assert.ok(answer.includes(getRunName(runDirectory)));
  assert.doesNotMatch(answer, /\d{4}-\d{2}:\d+/u);
  assert.ok(answer.includes(join(runDirectory, 'return.md')));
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

test('writes the report in Codex\'s words, local precedent ids pending', async (t) => {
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
  const report = readFileSync(join(run.runDirectory, 'return.md'), 'utf8');

  assert.match(report, /precedent, pending local id/u);
  assert.ok(report.includes(`- Undo: \`$autonomia:afk undo ${ getRunName(run.runDirectory) }\``));
  assert.ok(report.includes('- Answer with the decision\'s permanent id from this report: say '
    + 'that it stands, or name the choice that corrects it.'));
  assert.equal(report, toCodexWords(report));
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

test('appends each local decision once, by a hook, with the store granted or not', async (t) => {
  const place = makePlace(t);
  const directory = decisionsDirectory(place.home);
  const hook = { ...makeHook(place, '', { hook_event_name: 'Stop' }), event: 'Stop' };
  const first = { kind: 'model', session: SESSION, runRow: 1, choice: 'parse' };

  await type(place, '$autonomia:afk work');
  const decided = record(place, DECIDE);

  assert.equal(decided.status, 0, decided.stderr);
  assert.equal(readRunRows(readRun(place).runDirectory).at(-1)?.kind, 'decision');
  assert.deepEqual(readDecisionRows(directory).rows, []);
  answerStop(hook);
  assert.partialDeepStrictEqual(readDecisionRows(directory).rows, [first]);

  grantRoots(place.env);
  assert.equal(record(place, DECIDE).status, 0);
  assert.equal(readDecisionRows(directory).rows.length, 1);
  answerStop(hook);
  await type(place, '$autonomia:afk off');
  assert.partialDeepStrictEqual(readDecisionRows(directory).rows, [
    first, { ...first, runRow: 2 },
  ]);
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
