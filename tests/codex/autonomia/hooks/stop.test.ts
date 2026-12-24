import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { afkPlaces } from '../../../../hooks/codex/autonomia/afk/afk-places.ts';
import { markRepository } from '../../../../hooks/codex/autonomia/afk/mark-repository.ts';
import { ledger, reserve } from '../../../../hooks/codex/orchestra/jobs/ledger.ts';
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

test('asks once on an unjudged review and lets the next stop wait', (t) => {
  const codexRun = makeCodexRun(t);
  const { hook, run } = codexRun;

  writeFinish(run, {
    goals: GOALS,
    items: [{ id: 'F1', text: 'read it', check: { kind: 'review', paths: ['tracked.txt'] } }],
    fences: [],
  });

  const answer = answerStop(hook);

  assert.match(String(answer?.reason), /F1 unjudged/u);
  assert.doesNotMatch(String(answer?.reason), /record judge/u);
  assert.match(String(answerStop(hook)?.systemMessage),
    /^AFK is waiting for you since .*\nF1: Which command can check the review items/u);
  assert.equal(readState(codexRun).endedAt, undefined);
  assert.deepEqual(readRunRows(run.state.runDirectory).map(({ kind }) => kind),
    ['revision', 'ask']);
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
