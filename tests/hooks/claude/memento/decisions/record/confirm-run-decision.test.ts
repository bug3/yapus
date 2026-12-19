import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { startRun } from '../../../../../../hooks/claude/autonomia/afk/command/start-run.ts';
import { applyRecord } from '../../../../../../hooks/claude/autonomia/afk/record/apply-record.ts';
import type {
  RunState,
} from '../../../../../../hooks/claude/shared/afk/state/read-run-state.ts';
import {
  applyDecisionRequest,
} from '../../../../../../hooks/claude/memento/decisions/record/apply-decision-request.ts';
import {
  readDecisionRows,
} from '../../../../../../hooks/shared/decisions/read-decision-rows.ts';
import {
  getHarnessDirectory,
  getSessionPath,
} from '../../../../../../hooks/shared/sessions/get-session-path.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';
import { makeTempRepo } from '../../../../../helpers/make-temp-repo.ts';
import { runGit } from '../../../../../helpers/run-git.ts';
import { getRunName } from '../../../../../../hooks/shared/afk/get-run-directory.ts';

const SESSION_ID = 'afk-session';
const STARTED = '2026-12-01T09:00:00.000Z';
const DECIDED = '2026-12-01T10:00:00.000Z';
const ANSWERED = '2026-12-01T10:01:00.000Z';
const CONFIRMED = '2026-12-01T10:02:00.000Z';
const DECISION = {
  source: 'recommendation',
  subject: 'the config format',
  choice: 'JSON',
  reason: 'the project reads JSON',
  wayBack: 'revert the commit',
  publicInterface: false,
} as const;

interface Run {
  readonly dataDir: string;
  readonly state: RunState;
  readonly recordDirectory: string;
}

// The afk run's record writes the model row, the person's command finds it
// by the run index, the run directory's name and the row number: one test
// across the two programs' logic, since each one's own tests build the
// other's side by hand. Fixed times, so the ids hold in any month.
test('confirms by number the model row an afk run\'s decide wrote', (t) => {
  const run = startAfkRun(t);
  const decided = applyRecord(run.state, { kind: 'decide', ...DECISION }, DECIDED);

  logPrompt(run.state.projectRoot, ANSWERED, '1 ok');

  const confirmed = applyDecisionRequest(
    {
      recordDirectory: run.recordDirectory,
      dataDir: run.dataDir,
      sessionId: SESSION_ID,
      projectRoot: run.state.projectRoot,
    },
    { kind: 'confirm-run', row: 1, quote: '1 ok' },
    CONFIRMED,
  );
  const [model, confirmation] = readDecisionRows(run.recordDirectory).rows;

  assert.deepEqual(decided, {
    kind: 'text',
    text: 'recorded decision row 1 and row 2026-12:1 of the person\'s decision record\n',
  });
  assert.deepEqual(
    [model?.id, model?.kind, confirmation?.id, confirmation?.kind],
    ['2026-12:1', 'model', '2026-12:2', 'confirmation'],
  );
  assert.ok(confirmation?.kind === 'confirmation');
  assert.equal(confirmation.confirms, '2026-12:1');
  assert.deepEqual(confirmed, {
    kind: 'text',
    text: 'recorded confirmation row 2026-12:2 for decision 1 "the config format" of run '
      + `${ getRunName(run.state.runDirectory) }\n`,
  });
});

// An active run of SESSION_ID started at STARTED in a committed repository,
// through the start the afk command makes, so the run index holds it, with
// a record directory that does not exist until the first row.
function startAfkRun(t: TestContext): Run {
  const projectRoot = makeTempRepo(t);
  const dataDir = makeTempDir(t);
  const recordDirectory = join(makeTempDir(t), 'decisions');

  runGit(['commit', '--quiet', '--allow-empty', '--message', 'start'], projectRoot);

  const started = startRun({
    pluginDataDir: dataDir,
    dataDir,
    sessionId: SESSION_ID,
    projectRoot,
    workRoot: projectRoot,
    recordDirectory,
    startedAt: STARTED,
    hours: 1,
    nestedSessions: true,
    apiSteps: 0,
    text: undefined,
    billing: { authMethod: 'claude.ai', apiProvider: 'firstParty' },
    plan: { plan: undefined, planSource: 'none' },
  });

  assert.ok(started.kind === 'started');

  return { dataDir, state: started.state, recordDirectory };
}

// A line the person typed in the session at the ISO time, as the prompt log
// holds it.
function logPrompt(projectRoot: string, time: string, prompt: string): void {
  const path = getSessionPath(getHarnessDirectory(projectRoot, 'claude'), SESSION_ID, time);

  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${ JSON.stringify({ time, prompt }) }\n`);
}
