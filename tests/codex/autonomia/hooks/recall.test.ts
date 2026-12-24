import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { test, type TestContext } from 'node:test';
import { afkPlaces } from '../../../../hooks/codex/autonomia/afk/afk-places.ts';
import { answerRecall } from '../../../../hooks/codex/autonomia/afk/recall/answer-recall.ts';
import type { Hook } from '../../../../hooks/codex/session/read-hook.ts';
import { writeRunState } from '../../../../hooks/claude/autonomia/afk/state/write-run-state.ts';
import type { RunState } from '../../../../hooks/claude/shared/afk/state/read-run-state.ts';
import { getRunState } from '../../../hooks/claude/shared/afk/helpers/make-afk-run.ts';
import { makeTempDir } from '../../../helpers/make-temp-dir.ts';

const SESSION = 'codex-session';

interface CodexRun {
  readonly hook: Hook;
  readonly state: RunState;
  readonly stateDir: string;
}

// An active run of SESSION in a project, its state in Codex's state
// directory, which is also its plugin data directory, and the hook of a
// SessionStart of the session from the source given.
function makeCodexRun(t: TestContext, source: string): CodexRun {
  const home = makeTempDir(t);
  const projectRoot = makeTempDir(t);
  const env = { HOME: home, PATH: process.env.PATH };
  const { stateDir } = afkPlaces(env);
  const state = {
    ...getRunState(projectRoot, SESSION, new Date().toISOString()), pluginDataDir: stateDir,
  };

  mkdirSync(state.runDirectory, { recursive: true });
  writeRunState(stateDir, SESSION, state);

  return {
    hook: {
      env,
      input: { session_id: SESSION, hook_event_name: 'SessionStart', source, cwd: projectRoot },
      plugin: 'autonomia', version: '2.1.0', dependencies: [], root: projectRoot, home,
      session: SESSION, event: 'SessionStart', initial: projectRoot,
      runtime: join(home, 'runtime'),
    },
    state,
    stateDir,
  };
}

test('names the run text after a compaction during a run', (t) => {
  const { hook, state } = makeCodexRun(t, 'compact');
  const runText = join(relative(state.projectRoot, state.runDirectory), 'run.md');
  const answer = answerRecall(hook);

  assert.match(JSON.stringify(answer), /Skip .*judge R0/u);
  assert.match(JSON.stringify(answer), /record direction/u);
  assert.match(JSON.stringify(answer), /diff-reviewer.*finishItem.*result/u);
  assert.partialDeepStrictEqual(answer, { hookSpecificOutput: { hookEventName: 'SessionStart' } });
  assert.match(JSON.stringify(answer), new RegExp(`\`${ runText }\``, 'u'));
});

test('gives no answer after a compaction with no run, or after another start', (t) => {
  const { hook } = makeCodexRun(t, 'compact');
  const resume = makeCodexRun(t, 'resume');

  assert.equal(answerRecall({ ...hook, session: 'other-session' }), undefined);
  assert.equal(answerRecall(resume.hook), undefined);
  assert.equal(existsSync(afkPlaces(resume.hook.env).marker), false);
});

test('gives no answer and runs nothing after a compaction once the run has ended', (t) => {
  const { hook, state, stateDir } = makeCodexRun(t, 'compact');

  writeRunState(stateDir, SESSION, {
    ...state, endedAt: new Date().toISOString(), endReason: 'off',
  });
  // Another session's active run keeps afk-active once a program's hold
  // placed it, so a program run would leave the marker behind.
  writeRunState(stateDir, 'other-session', state);

  assert.equal(answerRecall(hook), undefined);
  assert.equal(existsSync(afkPlaces(hook.env).marker), false);
});

test('fails with the program\'s reason when the run state is not one', (t) => {
  const { hook, stateDir } = makeCodexRun(t, 'compact');

  writeFileSync(join(stateDir, 'sessions', SESSION, 'autonomia', 'afk.json'), '{}');

  assert.throws(() => answerRecall(hook), /is not a run state; the afk run is not given back/u);
});
