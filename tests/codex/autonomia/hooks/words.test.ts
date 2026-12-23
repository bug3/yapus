import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import { answerDoor } from '../../../../hooks/codex/autonomia/afk/door/answer-door.ts';
import { readSessionRun } from '../../../../hooks/codex/autonomia/afk/read-session-run.ts';
import { reserve } from '../../../../hooks/codex/orchestra/jobs/ledger.ts';
import { getRunName } from '../../../../hooks/shared/afk/get-run-directory.ts';
import { autonomia } from '../../../../hooks/codex/package/entries/autonomia.ts';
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
  answerStop, DECIDE, getContext, getMessage, HOUR_MS, makeHook, makePlace, markDeadRun, picked,
  readMarker, readRun, readTracked, record, REPOSITORY_MARKER, runAndEnd, SESSION, stateDir, type,
  withContextusOnly, writeClaudeRun, writeMarker,
} from './helpers/make-place.ts';

const STATE_MARKER = 'afk-active';
const OWN_DECISION = /Decision 1 in your decision record: \d{4}-\d{2}:1\./u;

test('allows a nested Claude task on a subscription after the first tool call', async (t) => {
  const place = makePlace(t);
  const start = await type(place, '$autonomia:afk finish the parser');
  const hook = makeHook(place, '', {
    hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'claude -p check' },
  });

  assert.equal(answerDoor({ ...hook, event: 'PreToolUse' }), undefined);
  assert.doesNotMatch(getContext(start), /turns off nested Claude/u);
});

test('keeps an explicit --no-nested even on a subscription', async (t) => {
  const place = makePlace(t);

  await type(place, '$autonomia:afk --no-nested finish the parser');
  const hook = makeHook(place, '', {
    hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'claude -p check' },
  });

  assert.match(JSON.stringify(answerDoor({ ...hook, event: 'PreToolUse' })), /--no-nested/u);
});

test('ends the run on off and removes both markers', async (t) => {
  const place = makePlace(t);

  await type(place, '$autonomia:afk go');

  const answer = await withContextusOnly(place, '$autonomia:afk off');

  assert.equal(readSessionRun(stateDir(place), SESSION).kind, 'ended');
  assert.equal(existsSync(join(stateDir(place), STATE_MARKER)), false);
  assert.equal(existsSync(join(place.repo, REPOSITORY_MARKER)), false);
  assert.equal(getMessage(answer), getContext(answer));
});

test('undoes the session\'s active run and brings its work back by its name', async (t) => {
  const place = makePlace(t);

  await type(place, '$autonomia:afk go');
  assert.equal(record(place, DECIDE).status, 0);
  writeFileSync(join(place.repo, 'tracked.txt'), 'run\n');

  const answer = await withContextusOnly(place, '$autonomia:afk undo');

  assert.match(getMessage(answer), /afk undo of `[^`]+`: back at the handover\./u);
  assert.equal(readTracked(place), 'start\n');
  assert.match(getMessage(answer), OWN_DECISION);
  assert.equal(readSessionRun(stateDir(place), SESSION).kind, 'ended');
  assert.equal(existsSync(join(place.repo, REPOSITORY_MARKER)), false);

  const name = getRunName(readRun(place).runDirectory);
  const back = await type(place, `$autonomia:afk undo ${ name }`);

  assert.match(getMessage(back), /back at the state the last undo replaced\./u);
  assert.match(getMessage(back), OWN_DECISION);
  assert.equal(readTracked(place), 'run\n');
  assert.match(getMessage(await type(place, '$autonomia:afk undo other/20T08-00-00Z')),
    /no run directory is named other\/20T08-00-00Z/u);
});

test('refuses an undo while a Claude Code run is active until its deadline', async (t) => {
  const place = makePlace(t);

  await runAndEnd(place);
  writeClaudeRun(place, 1);

  // The session moved into another repository, which holds no run or marker.
  const elsewhere = { input: { cwd: makePlace(t).repo } };
  const refused = await type(place, '$autonomia:afk undo', elsewhere);

  assert.match(getMessage(refused),
    /^\$autonomia:afk undo does not run: the Claude Code \/afk run of session claude-session /u);
  assert.equal(readTracked(place), 'run\n');

  writeClaudeRun(place, 13);
  markDeadRun(place);

  const undone = await type(place, '$autonomia:afk undo', elsewhere);

  assert.match(getMessage(undone), /back at the handover\./u);
  assert.equal(readTracked(place), 'start\n');
  assert.equal(existsSync(join(place.repo, REPOSITORY_MARKER)), false);
});

// The programs do not run: the prompt program answers with silence and the
// command program as one spawnSync killed at its limit.
test('gives an undo 480 seconds within the hook\'s limit and asks for it again', async (t) => {
  const place = makePlace(t);
  const { spawnSync } = childProcess;
  const silent = { pid: 0, status: 0, stdout: '', stderr: '' };
  const error = Object.assign(new Error('timed out'), { code: 'ETIMEDOUT' });
  const programs = new Map<string | undefined, object>([
    ['claude/autonomia/afk/prompt', silent],
    ['claude/autonomia/afk/command', { pid: 0, error }],
  ]);
  const limits: (number | undefined)[] = [];

  t.mock.method(childProcess, 'spawnSync', (
    file: string,
    args: readonly string[],
    options: childProcess.SpawnSyncOptionsWithStringEncoding,
  ) => {
    limits.push(options.timeout);

    return programs.get(args[1]) ?? spawnSync(file, args, options);
  });
  syncBuiltinESMExports();
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });

  const answer = await type(place, '$autonomia:afk undo');

  assert.equal(getMessage(answer), 'the afk command program ran past 480 seconds; type '
    + 'the same line again');
  assert.deepEqual(limits.slice(-2), [20_000, 480_000]);
  assert.equal(autonomia().handlers?.UserPromptSubmit?.timeout, 600);
});

test('starts, ends and undoes a run by the skill picker\'s link', async (t) => {
  const place = makePlace(t);
  const start = await type(place, picked(place, '--hours 1 change the file'));

  assert.match(getMessage(start), /^\$autonomia:afk started the run /u);
  assert.equal(readSessionRun(stateDir(place), SESSION).kind, 'active');

  writeFileSync(join(place.repo, 'tracked.txt'), 'run\n');
  await type(place, picked(place, 'off'));

  assert.equal(readSessionRun(stateDir(place), SESSION).kind, 'ended');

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
  const words = 'direction --stand started --spent 30 --drift none --next test';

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
