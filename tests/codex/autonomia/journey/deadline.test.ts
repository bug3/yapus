import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { writeRunState } from '../../../../hooks/claude/autonomia/afk/state/write-run-state.ts';
import { afkPlaces } from '../../../../hooks/codex/autonomia/afk/afk-places.ts';
import { live, makeLab } from '../../fixtures/make-lab.ts';
import {
  endedMarkers, markersOf, REPOSITORY_MARKER, resume, runOf, type Session, sessionOf,
} from './run-of.ts';
import { startWaiting } from './start-waiting.ts';

// Brings the deadline of the session's run forward to now, in its state and
// in its repository marker, as if the run's hours had passed.
function passDeadline({ lab, thread }: Session): void {
  const run = runOf(lab, thread);
  const deadline = new Date().toISOString();
  const marker = join(lab.cwd, REPOSITORY_MARKER);

  writeRunState(afkPlaces(lab.env).stateDir, thread, { ...run, deadline });
  writeFileSync(marker, readFileSync(marker, 'utf8').replace(run.deadline, deadline));
}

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
