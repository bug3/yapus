import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  getRunConflict,
} from '../../../../hooks/claude/autonomia/afk/command/get-run-conflict.ts';
import { afkPlaces } from '../../../../hooks/codex/autonomia/afk/afk-places.ts';
import { readStatus } from '../../../../hooks/codex/autonomia/commands/read-status.ts';
import { activeRun } from '../../../../hooks/shared/afk/active-run.ts';
import { live, makeLab } from '../../fixtures/make-lab.ts';
import type { Step } from '../../fixtures/start-provider.ts';
import {
  CLAUDE_SESSION, CLAUDE_STATE, endedMarkers, markersOf, resume, runOf, sessionOf,
} from './run-of.ts';
import { startWaiting } from './start-waiting.ts';

const CODEX_CONFLICT = 'A Codex AFK run owns this repository. End or recover it before starting '
  + 'here';

// A worker of a file that is not there, so orchestra answers and starts none.
function startReader(): Step {
  return { namespace: 'mcp__yapus_orchestra', name: 'start', args: {
    role: 'reader', criteria: 'Find the parser', paths: ['src/gone.ts'],
  } };
}

test('ends a run that waits on an ask when off is typed', { ...live, timeout: 120000 },
  async (t) => {
    const lab = makeLab(t);
    const ran = await startWaiting(lab, startReader);
    const session = sessionOf(lab, ran);
    const status = () => readStatus(afkPlaces(lab.env).stateDir, session.thread);

    await t.test('lets the stop pass while the failing item is asked', () => {
      assert.equal(runOf(lab, session.thread).endedAt, undefined);
      assert.partialDeepStrictEqual(status(), {
        phase: 'waiting', passed: 0, total: 1, asks: [{ items: ['F1'], question: 'Which name?' }],
      });
    });

    await t.test('hands a worker\'s start past the guard to orchestra', () => {
      const history = ran.messages.at(-1) ?? '';

      assert.match(history, /ENOENT: no such file or directory, lstat '[^']*src\/gone\.ts'/u);
      assert.doesNotMatch(history, /may send a change off the machine/u);
    });

    await resume(session, '$autonomia:afk status');

    await t.test('goes on waiting after its status is asked', () => {
      assert.equal(status().phase, 'waiting');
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
