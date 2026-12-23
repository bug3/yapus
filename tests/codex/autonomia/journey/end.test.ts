import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { afkPlaces } from '../../../../hooks/codex/autonomia/afk/afk-places.ts';
import { activeRun } from '../../../../hooks/shared/afk/active-run.ts';
import {
  getRunConflict,
} from '../../../../hooks/claude/autonomia/afk/command/get-run-conflict.ts';
import { writeRunState } from '../../../../hooks/claude/autonomia/afk/state/write-run-state.ts';
import { type Lab, live, makeLab } from '../../fixtures/make-lab.ts';
import { runScenario } from '../../fixtures/run-scenario.ts';
import type { Step } from '../../fixtures/start-provider.ts';
import {
  CLAUDE_SESSION, CLAUDE_STATE, endedMarkers, finish, lineOf, markersOf, type Ran,
  REPOSITORY_MARKER, resume, reviewedInstallation, revise, runOf, scripted, type Session,
  sessionOf, shell, START, STORE, writeList,
} from './run-of.ts';

const CODEX_CONFLICT = 'A Codex AFK run owns this repository. End or recover it before starting '
  + 'here';

function ask(lab: Lab, thread: string): Step {
  return shell(`${ lineOf(lab, thread, 'Record') } ask F1 --question "Which name?" `
    + '--reason "the text leaves it open"');
}

// A run whose stop passes as a wait: its list written and revised, its
// failing item checked by a stop, then asked.
async function startWaiting(lab: Lab): Promise<Ran> {
  return runScenario(lab, scripted(lab, [writeList, revise, finish, ask]), {
    prompt: START, install: await reviewedInstallation(lab), control: true, store: STORE,
  });
}

// Brings the deadline of the session's run forward to now, in its state and
// in its repository marker, as if the run's hours had passed.
function passDeadline({ lab, thread }: Session): void {
  const run = runOf(lab, thread);
  const deadline = new Date().toISOString();
  const marker = join(lab.cwd, REPOSITORY_MARKER);

  writeRunState(afkPlaces(lab.env).stateDir, thread, { ...run, deadline });
  writeFileSync(marker, readFileSync(marker, 'utf8').replace(run.deadline, deadline));
}

test('ends a run that waits on an ask when off is typed', { ...live, timeout: 120000 },
  async (t) => {
    const lab = makeLab(t);
    const session = sessionOf(lab, await startWaiting(lab));

    await t.test('lets the stop pass while the failing item is asked', () => {
      assert.equal(runOf(lab, session.thread).endedAt, undefined);
    });

    await t.test('has Claude Code\'s start conflict, called beside the fixture, refuse while '
      + 'the Codex run waits', () => {
      const dataDir = join(String(lab.env.HOME), CLAUDE_STATE);
      const target = { dataDir, sessionId: CLAUDE_SESSION };
      const request = { env: lab.env, time: new Date().toISOString() };

      assert.equal(activeRun(lab.cwd, lab.env), true);
      assert.equal(getRunConflict(target, lab.cwd, request), CODEX_CONFLICT);
    });

    await resume(session, '$autonomia:afk off');

    await t.test('ends the run on a typed off with both markers gone', () => {
      const run = runOf(lab, session.thread);

      assert.equal(run.endReason, 'off');
      assert.deepEqual(markersOf(lab), endedMarkers(lab, run.runId));
    });
  });

test('ends a run at the first stop past its deadline as time-limit',
  { ...live, timeout: 120000 }, async (t) => {
    const lab = makeLab(t);
    const session = sessionOf(lab, await startWaiting(lab));

    passDeadline(session);
    await resume(session, 'call it parse');

    const run = runOf(lab, session.thread);

    assert.equal(run.endReason, 'time-limit');
    assert.deepEqual(markersOf(lab), endedMarkers(lab, run.runId));
  });
