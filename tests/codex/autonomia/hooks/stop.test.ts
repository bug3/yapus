import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { afkPlaces } from '../../../../hooks/codex/autonomia/afk/afk-places.ts';
import { markRepository } from '../../../../hooks/codex/autonomia/afk/mark-repository.ts';
import { runProgram } from '../../../../hooks/codex/autonomia/afk/run-program.ts';
import {
  ledger, reserve, settle, snapshot,
} from '../../../../hooks/codex/orchestra/jobs/ledger.ts';
import type { Hook } from '../../../../hooks/codex/session/read-hook.ts';
import {
  getRestorePointRef,
} from '../../../../hooks/claude/autonomia/afk/restore-point/get-restore-point-ref.ts';
import { writeRunState } from '../../../../hooks/claude/autonomia/afk/state/write-run-state.ts';
import { stopReasons } from '../../../../hooks/claude/autonomia/afk/stop/stop-reasons.ts';
import { readRunRows } from '../../../../hooks/claude/shared/afk/record/read-run-rows.ts';
import {
  readRunState,
  type RunState,
} from '../../../../hooks/claude/shared/afk/state/read-run-state.ts';
import {
  getAfkDirectory,
  IGNORE_ALL,
  IGNORE_FILE,
  RUN_FILES,
} from '../../../../hooks/shared/afk/get-run-directory.ts';
import { recordRestorePoint } from '../../../../hooks/shared/afk/restore/record-restore-point.ts';
import { writeRestorePoint } from '../../../../hooks/shared/afk/restore/write-restore-point.ts';
import { getPlansDirectory } from '../../../../hooks/shared/plan-link/get-plans-directory.ts';
import { writeFinish } from '../../../hooks/claude/autonomia/afk/finish/write-finish.ts';
import {
  type AfkRun,
  getRunState,
} from '../../../hooks/claude/shared/afk/helpers/make-afk-run.ts';
import { makeTempDir } from '../../../helpers/make-temp-dir.ts';
import { makeTempFiles } from '../../../helpers/make-temp-repo.ts';
import { runGit } from '../../../helpers/run-git.ts';
import { answerStop } from './helpers/make-place.ts';

const SESSION = 'codex-session';
const HOUR_MS = 60 * 60 * 1000;
// Started this long ago, a run of 12 hours is past its deadline.
const PAST_HOURS = 13;
const REPOSITORY_MARKER = 'yapus-codex-afk';
const ERRORS = 'afk-stop-errors.log';
const FALLBACK = 'the afk stop hook could not run';
const GOALS = [{ id: 'G1', text: 'finish the parser' }] as const;
const FAILING = {
  goals: GOALS,
  items: [{ id: 'F1', text: 'fails', check: { kind: 'command', command: 'false' } }],
  fences: [],
};
const PASSING = {
  goals: GOALS,
  items: [{ id: 'F1', text: 'passes', check: { kind: 'command', command: 'true' } }],
  fences: [],
};

interface CodexRun {
  readonly hook: Hook;
  readonly run: AfkRun;
  readonly marker: string;
  readonly repositoryMarker: string;
}

// An active run of SESSION started at the ISO time in a repository with a
// tracked file, as a Codex start leaves it: its state in Codex's state
// directory, which is also its plugin data directory, its restore point, the
// afk-active marker and the repository marker naming it; and the hook of a
// Stop of the session.
function makeCodexRun(t: TestContext, startedAt = new Date().toISOString()): CodexRun {
  const home = makeTempDir(t);
  const env = { HOME: home, PATH: process.env.PATH };
  const { stateDir, marker } = afkPlaces(env);
  const projectRoot = makeTempFiles(t, [{ path: 'tracked.txt', text: 'start\n' }]);
  const state = {
    ...getRunState(projectRoot, SESSION, startedAt), pluginDataDir: stateDir,
    nestedSessions: false,
  };

  runGit(['add', '--all'], projectRoot);
  runGit(['commit', '--quiet', '--message', 'start'], projectRoot);
  mkdirSync(state.runDirectory, { recursive: true });
  writeFileSync(join(getAfkDirectory(projectRoot), IGNORE_FILE), IGNORE_ALL);
  writeRestorePoint(
    state.runDirectory,
    recordRestorePoint(projectRoot, getRestorePointRef(state.runId)),
  );
  writeRunState(stateDir, SESSION, state);
  writeFileSync(marker, `${ stateDir }\n`);
  markRepository(projectRoot, env, {
    id: state.runId, root: projectRoot, session: SESSION, deadline: state.deadline,
  });

  return {
    hook: {
      env,
      input: {
        session_id: SESSION, turn_id: 'turn-1', hook_event_name: 'Stop', cwd: projectRoot,
        stop_hook_active: false, last_assistant_message: 'done',
      },
      plugin: 'autonomia', version: '2.1.0', dependencies: [], root: projectRoot, home,
      session: SESSION, event: 'Stop', initial: projectRoot, runtime: join(home, 'runtime'),
    },
    run: {
      projectRoot, workRoot: projectRoot, dataDir: stateDir, pluginDataDir: stateDir, env,
      sessionId: SESSION, state,
    },
    marker,
    repositoryMarker: join(projectRoot, '.git', REPOSITORY_MARKER),
  };
}

function readState(codexRun: CodexRun): RunState {
  const read = readRunState(codexRun.run.dataDir, SESSION);

  assert.ok(read.kind === 'run');

  return read.state;
}

function readErrors(codexRun: CodexRun): string {
  return readFileSync(join(codexRun.run.dataDir, ERRORS), 'utf8');
}

test('sends the session back with the finish check\'s reason while an item fails', (t) => {
  const codexRun = makeCodexRun(t);

  writeFinish(codexRun.run, FAILING);

  const answer = answerStop(codexRun.hook);

  assert.equal(answer?.decision, 'block');
  assert.ok(String(answer.reason).startsWith(stopReasons.goOn));
  assert.match(String(answer.reason), /F1/u);
  assert.equal(readState(codexRun).endedAt, undefined);
  assert.deepEqual(
    [existsSync(codexRun.marker), existsSync(codexRun.repositoryMarker)],
    [true, true],
  );
});

test('ends the run once its finish list passes, with its report and no marker left', (t) => {
  const codexRun = makeCodexRun(t);

  writeFinish(codexRun.run, PASSING);

  const answer = answerStop(codexRun.hook);
  const state = readState(codexRun);

  assert.equal(answer?.systemMessage,
    'The /afk run has ended (finished); this session is no longer in afk mode.');
  assert.equal(state.endReason, 'finished');
  const report = readFileSync(join(state.runDirectory, RUN_FILES.report), 'utf8');

  assert.ok(report.startsWith(`# afk run ${ state.runId }: finished, 1 pass of 1 finish items; `
    + 'a goal of the handover is not verified.\n- Goals not verified: no start check R0 has a '
    + 'verdict.\n- Goal G1: finish the parser\n'));
  assert.match(String(answer.reason), /- Goal G1: finish the parser/u);
  assert.deepEqual(
    [existsSync(codexRun.marker), existsSync(codexRun.repositoryMarker)],
    [false, false],
  );
  assert.equal(answerStop(codexRun.hook), undefined);
});

test('ends the run past its deadline as time-limit, whatever tasks the input names', (t) => {
  const codexRun = makeCodexRun(t, new Date(Date.now() - PAST_HOURS * HOUR_MS).toISOString());
  const subagent = { id: 'a1', type: 'subagent', status: 'running', description: 'work' };
  const hook = {
    ...codexRun.hook, input: { ...codexRun.hook.input, background_tasks: [subagent] },
  };

  answerStop(hook);

  assert.equal(readState(codexRun).endReason, 'time-limit');
  assert.deepEqual(
    [existsSync(codexRun.marker), existsSync(codexRun.repositoryMarker)],
    [false, false],
  );
});

test('clears the repository marker of an ended run and runs nothing', (t) => {
  const codexRun = makeCodexRun(t);
  const { stateDir } = afkPlaces(codexRun.hook.env);

  writeRunState(stateDir, SESSION, {
    ...codexRun.run.state, endedAt: new Date().toISOString(), endReason: 'off',
  });
  // Another session's active run keeps afk-active once a program's hold
  // placed it, so a program run would leave the marker behind.
  writeRunState(stateDir, 'other-session', codexRun.run.state);
  rmSync(codexRun.marker);

  assert.equal(answerStop(codexRun.hook), undefined);
  assert.deepEqual(
    [existsSync(codexRun.marker), existsSync(codexRun.repositoryMarker)],
    [false, false],
  );
});

test('passes a stop of a session with no run and writes no marker', (t) => {
  const codexRun = makeCodexRun(t);
  const hook = { ...codexRun.hook, session: 'other-session' };

  rmSync(codexRun.marker);

  assert.equal(answerStop(hook), undefined);
  assert.equal(existsSync(codexRun.marker), false);
  assert.equal(existsSync(join(codexRun.run.dataDir, 'sessions', 'other-session')), false);
});

test('passes with no answer when the run state cannot be read', (t) => {
  const codexRun = makeCodexRun(t);
  const state = join(codexRun.run.dataDir, 'sessions', SESSION, 'autonomia', 'afk.json');

  rmSync(state);
  mkdirSync(state);

  assert.equal(answerStop(codexRun.hook), undefined);
  assert.match(readErrors(codexRun), /the stop could not be judged/u);
});

test('blocks three failed runs in a row with the fallback, then passes the fourth', (t) => {
  const codexRun = makeCodexRun(t);
  const missing = join(makeTempDir(t), 'missing.cjs');
  const hook = {
    ...codexRun.hook,
    env: { ...codexRun.hook.env, NODE_OPTIONS: `--require ${ JSON.stringify(missing) }` },
  };
  const answers = [1, 2, 3, 4].map(() => answerStop(hook));

  assert.deepEqual(answers.map((answer) => answer?.decision), [
    'block', 'block', 'block', undefined,
  ]);
  assert.ok(String(answers[0]?.reason).startsWith(
    `${ FALLBACK }; its error is in ${ join(codexRun.run.dataDir, ERRORS) }.`,
  ));
  assert.match(readErrors(codexRun), /the program exited with 2/u);
  assert.equal(readState(codexRun).endedAt, undefined);
});

test('starts the count of fallback blocks again once the program runs', (t) => {
  const codexRun = makeCodexRun(t);
  const missing = join(makeTempDir(t), 'missing.cjs');
  const failing = {
    ...codexRun.hook,
    env: { ...codexRun.hook.env, NODE_OPTIONS: `--require ${ JSON.stringify(missing) }` },
  };

  writeFinish(codexRun.run, FAILING);
  [1, 2, 3].forEach(() => answerStop(failing));
  answerStop(codexRun.hook);

  assert.match(String(answerStop(failing)?.reason), new RegExp(`^${ FALLBACK }`, 'u'));
});

test('keeps the direction block when counter removal fails', (t) => {
  const { hook, run } = makeCodexRun(t, new Date(Date.now() - HOUR_MS).toISOString());

  writeFinish(run, FAILING);
  mkdirSync(join(run.dataDir, 'sessions', SESSION, 'autonomia',
    `${ run.state.runId }_stop-fallbacks`));
  const answer = answerStop(hook);

  assert.equal(answer?.decision, 'block');
  assert.match(String(answer.reason), /record direction --stand/u);
  assert.match(String(answer.systemMessage), /^afk direction check/u);
  assert.match(readFileSync(join(run.dataDir, ERRORS), 'utf8'), /counter/u);
});

test('gives the direction facts once without asking for a Claude judge at the hour', (t) => {
  const { hook, run } = makeCodexRun(t, new Date(Date.now() - HOUR_MS).toISOString());

  writeFinish(run, FAILING);

  const answer = answerStop(hook);

  assert.match(String(answer?.reason), /F1 fail, exit 1/u);
  assert.match(String(answer?.reason), /record direction --stand/u);
  assert.match(String(answer?.reason), /Direction review D1 skipped on Codex/u);
  assert.match(String(answer?.systemMessage), /^afk direction check at .*1 fail/u);
  assert.doesNotMatch(String(answer?.reason), /launch orchestra:diff-reviewer|judge D1/u);
  assert.doesNotMatch(String(answerStop(hook)?.reason), /record direction/u);
  assert.deepEqual(readRunRows(run.state.runDirectory).map(({ kind }) => kind),
    ['revision', 'judge', 'check']);
});

test('names a ready slice once and counts the Codex job once across stops', (t) => {
  const { hook, run } = makeCodexRun(t);
  const plan = '2026-12/parser';
  const directory = join(getPlansDirectory(run.projectRoot), plan);

  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, 'plan.md'), [
    '## Slices', '', '| Id | Needs | Files |', '| --- | --- | --- |',
    '| S1 | | parser.ts |', '| S2 | | tests.ts |', '| S3 | S1 | words.ts |', '',
  ].join('\n'));
  writeRunState(run.dataDir, SESSION, { ...run.state, plan, planSource: 'prompt-log' });
  writeFinish(run, FAILING);
  reserve(join(hook.runtime, 'orchestra'), {
    role: 'builder', slice: 'S1', generation: 1, tree: 'a', call: 'c1', limit: 2, capacity: 2,
  });

  assert.match(String(answerStop(hook)?.reason), /ready and nobody builds them: S2\./u);
  assert.doesNotMatch(String(answerStop(hook)?.reason), /ready and nobody builds/u);
  assert.deepEqual(readRunRows(run.state.runDirectory).map(({ fields }) => fields.scope),
    [undefined, 'ready']);
  assert.match(readFileSync(join(run.state.runDirectory, RUN_FILES.report), 'utf8'),
    /Launches by agent type since the handover: 1 orchestra:builder\./u);
});

const REVIEW = {
  id: 'F1', text: 'read it', check: { kind: 'review', paths: ['tracked.txt'] },
} as const;

function reviewRun(t: TestContext): CodexRun {
  const current = makeCodexRun(t);

  writeFinish(current.run, { goals: GOALS, items: [REVIEW], fences: [] });
  writeFileSync(join(current.run.workRoot, 'tracked.txt'), 'changed\n');

  return current;
}

function judge({ hook, run }: CodexRun) {
  const prepared = runProgram('record', [run.dataDir, SESSION, 'judge', 'F1'], {
    stdin: '', env: hook.env, limitMs: 10000,
  });

  assert.ok(prepared.kind === 'exited' && prepared.status === 0);

  return latestJudge(run);
}

function latestJudge(run: AfkRun) {
  const row = readRunRows(run.state.runDirectory).at(-1);

  assert.ok(row?.kind === 'judge' && typeof row.fields.hash === 'string');

  return { runId: run.state.runId, item: 'F1', judgeRow: row.n, hash: row.fields.hash };
}

function startReview(hook: Hook, binding: {
  readonly review?: ReturnType<typeof judge>; readonly call?: string;
}) {
  const directory = join(hook.runtime, 'orchestra');
  const { id } = reserve(directory, {
    role: 'diff-reviewer', generation: 1, tree: 'tree', limit: 4, capacity: 4,
    call: 'bound', ...binding,
  });

  return { id, complete: (verdict: string) =>
    settle(directory, id, { generation: 1, state: 'completed', verdict }) };
}

test('finishes on a bound APPROVE despite a change outside the reviewed paths', (t) => {
  const current = reviewRun(t);
  const { hook, run } = current;

  answerStop(hook);
  const review = latestJudge(run);
  const job = startReview(hook, { review });

  job.complete('APPROVE');
  writeFileSync(join(run.workRoot, 'other.txt'), 'unrelated\n');
  answerStop(hook);

  assert.equal(readState(current).endReason, 'finished');
  assert.partialDeepStrictEqual(readRunRows(run.state.runDirectory).at(-1)?.fields, {
    kind: 'verdict', agentId: job.id, hash: review.hash, item: 'F1', verdict: 'APPROVE',
  });
});

test('keeps the hash at start when a later judge sees changed paths', (t) => {
  const current = reviewRun(t);
  const { hook, run } = current;
  const review = judge(current);
  const job = startReview(hook, { review });

  writeFileSync(join(run.workRoot, 'tracked.txt'), 'another change\n');
  judge(current);
  job.complete('APPROVE');
  answerStop(hook);

  assert.equal(readState(current).endedAt, undefined);
  const rows = readRunRows(run.state.runDirectory);

  assert.equal(rows.find(({ kind }) => kind === 'verdict')?.fields.hash, review.hash);
});

test('offers a new review after the reviewed text changes', (t) => {
  const current = reviewRun(t);
  const { hook, run } = current;

  startReview(hook, { review: judge(current) }).complete('APPROVE');
  const rows = readRunRows(run.state.runDirectory);

  writeFinish(run, { goals: GOALS, items: [{ ...REVIEW, text: 'check more' }], fences: [] },
    rows.map(({ fields }) => fields));
  assert.match(String(answerStop(hook)?.reason), /finishItem.*F1/u);
  assert.equal(readState(current).endedAt, undefined);
  assert.deepEqual(readRunRows(run.state.runDirectory).map(({ kind }) => kind),
    ['revision', 'judge', 'revision', 'verdict', 'judge']);
});

test('records REWORK once across stops and keeps the item failing without an ask', (t) => {
  const current = reviewRun(t);
  const { hook, run } = current;

  startReview(hook, { review: judge(current) }).complete('REWORK');
  assert.match(String(answerStop(hook)?.reason), /F1 fail.*rework/u);
  assert.match(String(answerStop(hook)?.reason), /F1 fail/u);
  assert.deepEqual(readRunRows(run.state.runDirectory).map(({ kind }) => kind),
    ['revision', 'judge', 'verdict']);
});

test('waits for the bound job and ignores ordinary reviews and another run', (t) => {
  const current = reviewRun(t);
  const { hook, run } = current;
  const review = judge(current);

  startReview(hook, { call: 'ordinary' }).complete('APPROVE');
  const other = { ...review, runId: '2025-01-01T00-00-00Z' };

  startReview(hook, { call: 'other', review: other }).complete('APPROVE');
  const job = startReview(hook, { review });

  assert.ok(String(answerStop(hook)?.reason).includes(job.id));
  assert.deepEqual(readRunRows(run.state.runDirectory).map(({ kind }) => kind),
    ['revision', 'judge']);
  job.complete('APPROVE');
  answerStop(hook);
  assert.equal(readState(current).endReason, 'finished');
});

test('prepares the review at Stop and asks once if no job starts by the next Stop', (t) => {
  const { hook, run } = reviewRun(t);
  const answer = answerStop(hook);

  assert.equal(answer?.decision, 'block');
  assert.match(String(answer.reason), /start.*diff-reviewer.*finishItem.*F1/u);
  assert.doesNotMatch(String(answer.reason), /record judge/u);
  assert.deepEqual(readRunRows(run.state.runDirectory).map(({ kind }) => kind),
    ['revision', 'judge']);
  assert.match(readFileSync(join(run.state.runDirectory, 'judge/F1.diff'), 'utf8'), /\+changed/u);
  assert.match(String(answerStop(hook)?.reason), /Asked/u);
  assert.match(String(answerStop(hook)?.systemMessage), /^AFK is waiting/u);
  assert.equal(readRunRows(run.state.runDirectory).filter(({ kind }) => kind === 'ask').length, 1);
});

test('opens a new review after an ask without judging unchanged work twice', (t) => {
  const { hook, run } = reviewRun(t);

  answerStop(hook);
  const first = latestJudge(run);

  assert.doesNotMatch(String(answerStop(hook)?.reason), /finishItem/u);
  writeFileSync(join(run.workRoot, 'other.txt'), 'unrelated\n');
  assert.match(String(answerStop(hook)?.systemMessage), /^AFK is waiting/u);
  assert.deepEqual(readRunRows(run.state.runDirectory).map(({ kind }) => kind),
    ['revision', 'judge', 'ask']);
  writeFileSync(join(run.workRoot, 'tracked.txt'), 'changed again\n');
  const next = answerStop(hook);

  assert.equal(next?.decision, 'block');
  assert.match(String(next.reason), /finishItem.*F1/u);
  assert.notEqual(latestJudge(run).hash, first.hash);
  assert.doesNotMatch(String(answerStop(hook)?.reason), /finishItem/u);
});

test('shows REWORK on the new hash even while the previous ask is live', (t) => {
  const { hook, run } = reviewRun(t);

  answerStop(hook);
  answerStop(hook);
  writeFileSync(join(run.workRoot, 'tracked.txt'), 'another change\n');
  assert.match(String(answerStop(hook)?.reason), /finishItem.*F1/u);
  startReview(hook, { review: latestJudge(run) }).complete('REWORK');
  assert.match(String(answerStop(hook)?.reason), /F1 fail.*rework/u);
});

test('offers a review when an asked empty diff gains work', (t) => {
  const { hook, run } = makeCodexRun(t);

  writeFinish(run, { goals: GOALS, items: [REVIEW], fences: [] });
  answerStop(hook);
  answerStop(hook);
  assert.match(String(answerStop(hook)?.systemMessage), /^AFK is waiting/u);
  writeFileSync(join(run.workRoot, 'tracked.txt'), 'new work\n');
  assert.match(String(answerStop(hook)?.reason), /finishItem.*F1/u);
});

test('asks again with the new cause when the review of an asked item does not start', (t) => {
  const { hook, run } = makeCodexRun(t);

  writeFinish(run, { goals: GOALS, items: [REVIEW], fences: [] });
  answerStop(hook);
  answerStop(hook);
  writeFileSync(join(run.workRoot, 'tracked.txt'), 'new work\n');
  assert.match(String(answerStop(hook)?.reason), /finishItem.*F1/u);
  assert.match(String(answerStop(hook)?.reason), /The review did not start\. Asked/u);
  assert.equal(readRunRows(run.state.runDirectory).at(-1)?.fields.reason,
    'The review did not start');
  assert.match(String(answerStop(hook)?.systemMessage), /^AFK is waiting/u);
});

test('offers the first start even after the main agent ran record judge', (t) => {
  const current = reviewRun(t);

  judge(current);
  assert.match(String(answerStop(current.hook)?.reason), /finishItem.*F1/u);
  assert.deepEqual(readRunRows(current.run.state.runDirectory).map(({ kind }) => kind),
    ['revision', 'judge']);
});

test('stops polling a bound review whose controller is gone', (t) => {
  const { hook, run } = reviewRun(t);
  const directory = join(hook.runtime, 'orchestra');

  answerStop(hook);
  startReview(hook, { review: latestJudge(run) });
  const saved = snapshot(directory);

  writeFileSync(ledger(directory), JSON.stringify({
    ...saved, jobs: saved.jobs.map((job) => ({ ...job, pid: 2147483647 })),
  }));
  assert.match(String(answerStop(hook)?.reason), /controller.*Asked/u);
});

test('reports a verdict write failure and retries the completed APPROVE', (t) => {
  const current = reviewRun(t);
  const { hook, run } = current;
  const bin = makeTempDir(t);

  answerStop(hook);
  startReview(hook, { review: latestJudge(run) }).complete('APPROVE');
  writeFileSync(join(bin, 'bash'), '#!/bin/sh\n'
    + 'case "$2" in */verdict/codex) echo "write failed" >&2; exit 2;; esac\n'
    + 'exec /bin/bash "$@"\n', { mode: 0o700 });
  const env = { ...hook.env, PATH: `${ bin }:${ hook.env.PATH ?? '' }` };
  const answer = answerStop({ ...hook, env });

  assert.match(String(answer?.reason), /write failed/u);
  assert.deepEqual(readRunRows(run.state.runDirectory).map(({ kind }) => kind),
    ['revision', 'judge']);
  answerStop(hook);
  assert.equal(readState(current).endReason, 'finished');
});

test('allows a preparation that takes longer than ten seconds', (t) => {
  const { hook } = reviewRun(t);
  const bin = makeTempDir(t);

  writeFileSync(join(bin, 'git'), '#!/bin/sh\n'
    + 'if [ "$1" = --glob-pathspecs ]; then sleep 11; fi\n'
    + 'PATH="${PATH#*:}" exec git "$@"\n', { mode: 0o700 });
  const env = { ...hook.env, PATH: `${ bin }:${ hook.env.PATH ?? '' }` };
  const answer = answerStop({ ...hook, env });

  assert.match(String(answer?.reason), /finishItem.*F1/u);
});

test('asks once after a refused start reaches its launch limit', (t) => {
  const { hook, run } = reviewRun(t);

  answerStop(hook);
  assert.equal(reserve(join(hook.runtime, 'orchestra'), {
    role: 'diff-reviewer', generation: 1, tree: 'tree', call: 'limited', limit: 0, capacity: 1,
    review: latestJudge(run),
  }).kind, 'over-limit');
  assert.match(String(answerStop(hook)?.reason), /Asked/u);
  answerStop(hook);
  assert.equal(readRunRows(run.state.runDirectory).filter(({ kind }) => kind === 'ask').length, 1);
});

test('asks once after a job ends without a verdict', (t) => {
  const current = reviewRun(t);
  const { hook, run } = current;

  answerStop(hook);
  startReview(hook, { review: latestJudge(run) }).complete('INCOMPLETE');
  assert.match(String(answerStop(hook)?.reason), /Asked/u);
  answerStop(hook);
  assert.deepEqual(readRunRows(run.state.runDirectory)
    .filter(({ kind }) => kind === 'ask' || kind === 'verdict').map(({ kind }) => kind), ['ask']);
});

test('explains an empty diff and asks only on its second Stop', (t) => {
  const codexRun = makeCodexRun(t);
  const { hook, run } = codexRun;

  writeFinish(run, {
    goals: GOALS,
    items: [{ id: 'F1', text: 'read it', check: { kind: 'review', paths: ['tracked.txt'] } }],
    fences: [],
  });

  const answer = answerStop(hook);

  assert.match(String(answer?.reason), /the diff of F1 is empty/u);
  assert.doesNotMatch(String(answer?.reason), /record judge/u);
  assert.deepEqual(readRunRows(run.state.runDirectory).map(({ kind }) => kind), ['revision']);
  assert.match(String(answerStop(hook)?.reason), /Asked/u);
  assert.match(String(readRunRows(run.state.runDirectory).at(-1)?.fields.reason),
    /diff of F1 is empty/u);
  assert.match(String(answerStop(hook)?.systemMessage),
    /^AFK is waiting for you since .*\nF1: Which command can check the review items/u);
  assert.equal(readState(codexRun).endedAt, undefined);
  assert.deepEqual(readRunRows(run.state.runDirectory).map(({ kind }) => kind),
    ['revision', 'ask']);
});

test('gives a missing branch its own repair turn after an empty diff', (t) => {
  const { hook, run } = makeCodexRun(t);
  const list = { goals: GOALS, items: [REVIEW], fences: [] };

  writeFinish(run, list);
  answerStop(hook);
  const rows = readRunRows(run.state.runDirectory);

  writeFinish(run, { ...list, branch: 'missing' }, rows.map(({ fields }) => fields));
  assert.match(String(answerStop(hook)?.reason), /branch missing.*open it/u);
  assert.deepEqual(readRunRows(run.state.runDirectory).map(({ kind }) => kind),
    ['revision', 'revision']);
  assert.match(String(answerStop(hook)?.reason), /Asked/u);
  assert.match(String(readRunRows(run.state.runDirectory).at(-1)?.fields.reason), /branch missing/u);
});

test('skips the end reading while nested sessions are allowed', (t) => {
  const codexRun = makeCodexRun(t);
  const { hook, run } = codexRun;
  const bin = makeTempDir(t);

  writeFileSync(join(bin, 'claude'), '#!/bin/sh\ntouch "$HOME/usage"\n', { mode: 0o700 });
  writeRunState(run.dataDir, SESSION, { ...run.state, nestedSessions: true });
  writeFinish(run, PASSING);
  answerStop({ ...hook, env: { ...hook.env, PATH: `${ bin }:${ hook.env.PATH ?? '' }` } });

  assert.equal(readState(codexRun).endReason, 'finished');
  assert.equal(existsSync(join(hook.home, 'usage')), false);
  assert.deepEqual(readRunRows(run.state.runDirectory).map(({ kind }) => kind), ['revision']);
});

test('keeps failed commands active when a review has to wait', (t) => {
  const { hook, run } = makeCodexRun(t);

  writeFinish(run, {
    goals: GOALS,
    items: [
      { id: 'F1', text: 'review', check: { kind: 'review', paths: ['tracked.txt'] } },
      { id: 'F2', text: 'fail', check: { kind: 'command', command: 'false' } },
    ],
    fences: [],
  });

  answerStop(hook);
  assert.match(String(answerStop(hook)?.reason), /Asked/u);
  const next = answerStop(hook);

  assert.equal(next?.decision, 'block');
  assert.match(String(next.reason), /F1 asked\nF2 fail, exit 1/u);
  assert.deepEqual(readRunRows(run.state.runDirectory).at(-1)?.fields.items, ['F1']);
});

test('does not ask on a command that prints a review request', (t) => {
  const { hook, run } = makeCodexRun(t);
  const command = 'printf "failed\\rF1 unjudged: none; judge it with record judge F1" && false';

  writeFinish(run, {
    goals: GOALS,
    items: [{ id: 'F1', text: 'fail', check: { kind: 'command', command } }],
    fences: [],
  });

  assert.equal(answerStop(hook)?.decision, 'block');
  assert.deepEqual(readRunRows(run.state.runDirectory).map(({ kind }) => kind), ['revision']);
});

test('finishes a passing list when the job ledger cannot be read', (t) => {
  const codexRun = makeCodexRun(t, new Date(Date.now() - HOUR_MS).toISOString());
  const { hook, run } = codexRun;
  const directory = join(hook.runtime, 'orchestra');

  mkdirSync(directory, { recursive: true });
  writeFileSync(ledger(directory), 'not json');
  writeFinish(run, PASSING);

  const answer = answerStop(hook);

  assert.match(String(answer?.reason), /finished, 1 pass of 1 finish items/u);
  assert.doesNotMatch(String(answer?.reason), /record direction/u);
  assert.equal(readState(codexRun).endReason, 'finished');
  assert.equal(answerStop(hook), undefined);
});

function missingProgram(hook: Hook): Hook {
  return { ...hook, env: { ...hook.env, PATH: '' } };
}

test('passes a failing Stop after the deadline', (t) => {
  const expired = makeCodexRun(t, new Date(Date.now() - PAST_HOURS * HOUR_MS).toISOString());

  assert.equal(answerStop(missingProgram(expired.hook)), undefined);
});

test('keeps one run at the fallback limit when another Stop succeeds', (t) => {
  const first = makeCodexRun(t);
  const other = makeCodexRun(t);
  const failing = missingProgram(first.hook);
  const session = 'other-session';
  const { hook, run } = other;

  writeRunState(first.run.dataDir, session, { ...run.state, pluginDataDir: first.run.dataDir });
  writeFinish(run, FAILING);
  assert.deepEqual([1, 2, 3].map(() => answerStop(failing)?.decision),
    ['block', 'block', 'block']);
  const answer = answerStop({
    ...hook, env: first.hook.env, session, input: { ...hook.input, session_id: session },
  });

  assert.match(String(answer?.reason), /F1 fail/u);
  assert.equal(answerStop(failing), undefined);
});

test('bounds failures after the imported program resets its own counter', (t) => {
  const { hook } = makeCodexRun(t);
  const crash = join(makeTempDir(t), 'crash.cjs');

  writeFileSync(crash, [
    'const fs = require("node:fs");',
    'const remove = fs.rmSync;',
    'fs.rmSync = (path, options) => {',
    '  remove(path, options);',
    '  if (path.endsWith("/afk-stop-fallbacks")) process.exit(2);',
    '};',
    'require("node:module").syncBuiltinESMExports();',
  ].join('\n'));
  const env = { ...hook.env, NODE_OPTIONS: `--require ${ JSON.stringify(crash) }` };

  assert.deepEqual([1, 2, 3, 4].map(() => answerStop({ ...hook, env })?.decision),
    ['block', 'block', 'block', undefined]);
});
