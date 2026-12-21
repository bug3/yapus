import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { readSessionRun } from '../../../../hooks/codex/autonomia/afk/read-session-run.ts';
import { reserve } from '../../../../hooks/codex/orchestra/jobs/ledger.ts';
import { readLimit } from '../../../../hooks/shared/settings/read-limit.ts';
import {
  writeRunState,
} from '../../../../hooks/claude/autonomia/afk/state/write-run-state.ts';
import {
  readRunRows,
} from '../../../../hooks/claude/shared/afk/record/read-run-rows.ts';
import {
  readRunState,
} from '../../../../hooks/claude/shared/afk/state/read-run-state.ts';
import { getRunState } from '../../../hooks/claude/shared/afk/helpers/make-afk-run.ts';
import {
  answerStop, getContext, getMessage, HOUR_MS, makeHook, makePlace, markDeadRun, picked,
  readMarker, readRun, readTracked, record, REPOSITORY_MARKER, runAndEnd, SESSION, stateDir, type,
  withContextusOnly, writeClaudeRun, writeMarker,
} from './helpers/make-place.ts';

const STATE_MARKER = 'afk-active';

test('ends the run on off and removes both markers', async (t) => {
  const place = makePlace(t);

  await type(place, '$autonomia:afk go');

  const answer = await withContextusOnly(place, '$autonomia:afk off');

  assert.equal(readSessionRun(stateDir(place), SESSION).kind, 'ended');
  assert.equal(existsSync(join(stateDir(place), STATE_MARKER)), false);
  assert.equal(existsSync(join(place.repo, REPOSITORY_MARKER)), false);
  assert.equal(getMessage(answer), getContext(answer));
});

test('undoes the session\'s active run after taking its own marker away', async (t) => {
  const place = makePlace(t);

  await type(place, '$autonomia:afk go');
  writeFileSync(join(place.repo, 'tracked.txt'), 'run\n');

  const answer = await withContextusOnly(place, '$autonomia:afk undo');

  assert.match(getMessage(answer), /afk undo of `[^`]+`: back at the handover\./u);
  assert.equal(readTracked(place), 'start\n');
  assert.equal(readSessionRun(stateDir(place), SESSION).kind, 'ended');
  assert.equal(existsSync(join(place.repo, REPOSITORY_MARKER)), false);
});

test('restores the tree an undo replaced with a second undo', async (t) => {
  const place = makePlace(t);

  await runAndEnd(place);
  await type(place, '$autonomia:afk undo');

  const answer = await type(place, '$autonomia:afk undo');

  assert.match(getMessage(answer), /back at the state the last undo replaced\./u);
  assert.equal(readTracked(place), 'run\n');
});

test('refuses an undo while a Claude Code run is active and resets nothing', async (t) => {
  const place = makePlace(t);

  await runAndEnd(place);
  writeClaudeRun(place, 1);

  const answer = await type(place, '$autonomia:afk undo');

  assert.match(getMessage(answer),
    /^\$autonomia:afk undo does not run: the Claude Code \/afk run of session claude-session /u);
  assert.equal(readTracked(place), 'run\n');
});

test('undoes while a Claude Code run past its deadline stands', async (t) => {
  const place = makePlace(t);

  await runAndEnd(place);
  writeClaudeRun(place, 13);

  const answer = await type(place, '$autonomia:afk undo');

  assert.match(getMessage(answer), /back at the handover\./u);
  assert.equal(readTracked(place), 'start\n');
});

test('clears a marker past its deadline before an undo', async (t) => {
  const place = makePlace(t);

  await runAndEnd(place);
  markDeadRun(place);

  const answer = await type(place, '$autonomia:afk undo');

  assert.match(getMessage(answer), /back at the handover\./u);
  assert.equal(existsSync(join(place.repo, REPOSITORY_MARKER)), false);
});

test('ends a run on off sent as the skill picker\'s link', async (t) => {
  const place = makePlace(t);

  await type(place, '$autonomia:afk go');
  await type(place, picked(place, 'off'));

  assert.equal(readSessionRun(stateDir(place), SESSION).kind, 'ended');
});

test('undoes a run on undo sent as the skill picker\'s link', async (t) => {
  const place = makePlace(t);

  await runAndEnd(place);

  const answer = await type(place, picked(place, 'undo'));

  assert.match(getMessage(answer), /back at the handover\./u);
  assert.equal(readTracked(place), 'start\n');
});

test('ends a subscription run without calling Claude for usage or recording a reading',
  async (t) => {
    const place = makePlace(t);

    await type(place, '$autonomia:afk finish the parser');

    const hook = makeHook(place, '', {});
    const run = readRun(place);

    writeFileSync(join(run.runDirectory, 'finish.json'), JSON.stringify({
      goals: [{ id: 'G1', text: 'finish the parser' }],
      items: [{ id: 'F1', text: 'done', check: { kind: 'command', command: 'true' } }],
      fences: [],
    }));
    const revised = record(place, 'revise --reason handover');

    assert.equal(revised.status, 0, revised.stderr);

    const answer = answerStop({
      ...hook, event: 'Stop', input: { ...hook.input, hook_event_name: 'Stop' },
    });

    assert.match(String(answer?.reason), /finished, 1 pass of 1 finish items/u);
    assert.equal(existsSync(join(place.home, 'usage')), false);
    assert.deepEqual(readRunRows(run.runDirectory).map(({ kind }) => kind), ['revision']);
  });

test('keeps revision zero goals through a revision that asks for a judge', async (t) => {
  const place = makePlace(t);

  await type(place, '$autonomia:afk --no-nested finish the parser');

  const run = readRun(place);
  const path = join(run.runDirectory, 'finish.json');
  const list = {
    goals: [{ id: 'G1', text: 'finish the parser' }],
    items: [{ id: 'F1', text: 'parse', check: { kind: 'command', command: 'true' } }],
    fences: [],
  };

  writeFileSync(path, JSON.stringify(list));
  assert.equal(record(place, 'revise --reason handover').status, 0);
  writeFileSync(path, JSON.stringify({ ...list, goals: [{ id: 'G1', text: 'change' }] }));
  assert.match(record(place, 'revise --reason change').stderr, /changes the goals of revision 0/u);
  writeFileSync(path, JSON.stringify({ ...list, branch: 'main' }));
  assert.equal(record(place, 'revise --reason branch').status, 0);
  await type(place, '$autonomia:afk off');

  const report = readFileSync(join(run.runDirectory, 'return.md'), 'utf8');

  assert.match(report, /revision R1 has no verdict/u);
  assert.match(report, /- Goal G1: finish the parser/u);
});

test('records direction answers and requires the outcome of the previous change', async (t) => {
  const place = makePlace(t);
  const words = 'direction --stand started --drift none --next test';

  await type(place, '$autonomia:afk finish the parser');
  assert.equal(record(place, words).status, 0);
  assert.equal(record(place, words).status, 2);
  assert.equal(record(place, `${ words } --previous tested`).status, 0);
  await type(place, '$autonomia:afk off');

  const report = readFileSync(join(readRun(place).runDirectory, 'return.md'), 'utf8');

  assert.match(report, /- Direction: 2 rows; the last, at .*: started; drift: none; next: test\./u);
});

test('counts the run jobs on off and restores the remaining launch budget', async (t) => {
  const place = makePlace(t);
  const directory = join(makeHook(place, '', {}).runtime, 'orchestra');
  const job = { role: 'reader', generation: 1, tree: 'a', limit: 2, capacity: 2 };

  reserve(directory, { ...job, call: 'before' });
  await type(place, '$autonomia:afk finish the parser');
  reserve(directory, { ...job, call: 'during' });
  await type(place, '$autonomia:afk off');

  const report = readFileSync(join(readRun(place).runDirectory, 'return.md'), 'utf8');

  assert.match(report, /Launches by agent type since the handover: 1 orchestra:reader\./u);
  assert.partialDeepStrictEqual(readLimit(stateDir(place), SESSION), { kind: 'value', value: 61 });
});

test('ignores plain /afk undo without restoring files', async (t) => {
  const place = makePlace(t);

  await runAndEnd(place);
  assert.equal(await type(place, '/afk undo'), undefined);
  assert.equal(readTracked(place), 'run\n');
});

test('leaves the successor marker when an expired session types off', async (t) => {
  const place = makePlace(t);

  await type(place, '$autonomia:afk work');
  const state = stateDir(place);
  const original = readRunState(state, SESSION);

  assert.equal(original.kind, 'run');
  writeRunState(state, SESSION, {
    ...original.state, deadline: new Date(Date.now() - HOUR_MS).toISOString(),
  });
  const other = getRunState(place.repo, 'other', new Date().toISOString());
  const successor = {
    id: other.runId, session: 'other', root: place.repo, deadline: other.deadline,
  };

  writeRunState(state, 'other', { ...other, pluginDataDir: state });
  writeMarker(place, successor);
  await type(place, '$autonomia:afk off');
  assert.deepEqual(readMarker(place), successor);
});
