import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { afkPlaces } from '../../../../hooks/codex/autonomia/afk/afk-places.ts';
import { markRepository } from '../../../../hooks/codex/autonomia/afk/mark-repository.ts';
import { answerStop } from '../../../../hooks/codex/autonomia/afk/stop/answer-stop.ts';
import type { Hook } from '../../../../hooks/codex/session/read-hook.ts';
import {
  getRestorePointRef,
} from '../../../../hooks/claude/autonomia/afk/restore-point/get-restore-point-ref.ts';
import { writeRunState } from '../../../../hooks/claude/autonomia/afk/state/write-run-state.ts';
import { stopReasons } from '../../../../hooks/claude/autonomia/afk/stop/stop-reasons.ts';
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
import { writeFinish } from '../../../hooks/claude/autonomia/afk/finish/write-finish.ts';
import {
  type AfkRun,
  getRunState,
} from '../../../hooks/claude/shared/afk/helpers/make-afk-run.ts';
import { makeTempDir } from '../../../helpers/make-temp-dir.ts';
import { makeTempFiles } from '../../../helpers/make-temp-repo.ts';
import { runGit } from '../../../helpers/run-git.ts';

const SESSION = 'codex-session';
const HOUR_MS = 60 * 60 * 1000;
// Started this long ago, a run of 12 hours is past its deadline.
const PAST_HOURS = 13;
const REPOSITORY_MARKER = 'yapus-codex-afk';
const ERRORS = 'afk-stop-errors.log';
const FALLBACK = 'the afk stop hook could not run';
const FAILING = {
  items: [{ id: 'F1', text: 'fails', check: { kind: 'command', command: 'false' } }],
  fences: [],
};
const PASSING = {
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
  const state = { ...getRunState(projectRoot, SESSION, startedAt), pluginDataDir: stateDir };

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
  assert.equal(existsSync(join(state.runDirectory, RUN_FILES.report)), true);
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
