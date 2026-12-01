import assert from 'node:assert/strict';
import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { startRun } from '../../../../../../hooks/claude/delegator/afk/command/start-run.ts';
import type {
  RunState,
} from '../../../../../../hooks/claude/delegator/afk/state/read-run-state.ts';
import {
  readDecisionRows,
} from '../../../../../../hooks/claude/delegator/decisions/store/read-decision-rows.ts';
import {
  getSessionPath,
} from '../../../../../../hooks/claude/delegator/sessions/get-session-path.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';
import { makeTempRepo } from '../../../../../helpers/make-temp-repo.ts';
import { runGit } from '../../../../../helpers/run-git.ts';

const HOOKS = join(import.meta.dirname, '..', '..', '..', '..', '..', '..', 'hooks');
const RUN_SH = join(HOOKS, 'run.sh');
const AFK_RECORD = 'claude/delegator/afk/record';
const DECISIONS_RECORD = 'claude/delegator/decisions/record';
const SUBPROCESS_TIMEOUT_MS = 10000;
const SESSION_ID = 'afk-session';
const MINUTE_MS = 60 * 1000;
const DECIDE = [
  'decide',
  '--subject', 'the config format',
  '--choice', 'JSON',
  '--reason', 'the project reads JSON',
  '--way-back', 'revert the commit',
];

interface Run {
  readonly dataDir: string;
  readonly state: RunState;
  readonly recordDirectory: string;
}

// The afk run's record program writes the model row, the person's command
// finds it by the run index, the run directory's name and the row number:
// one test across the two programs, since each one's own tests build the
// other's side by hand.
test('confirms by number the model row an afk run\'s decide wrote', (t) => {
  const run = startAfkRun(t);
  const before = getMonth();
  const decideRun = runProgram(AFK_RECORD, [run.dataDir, SESSION_ID, ...DECIDE]);

  logPrompt(run.state.projectRoot, new Date(Date.now() + MINUTE_MS).toISOString(), '1 ok');

  const confirmRun = runProgram(DECISIONS_RECORD, [
    run.recordDirectory, run.dataDir, SESSION_ID, run.state.projectRoot,
    'confirm', '1', '--quote', '1 ok',
  ]);
  const after = getMonth();
  const [model, confirmation] = readDecisionRows(run.recordDirectory).rows;

  assert.deepEqual([decideRun.status, decideRun.stderr], [0, '']);
  assert.deepEqual([model?.kind, confirmation?.kind], ['model', 'confirmation']);
  // Each row goes to the month file of the time its program wrote it, so a
  // test that crosses the end of a UTC month finds the model row in either.
  // The confirmation is row 2 of the model row's month file, else row 1 of
  // the next month's.
  const confirmationId = model?.id === `${ after }:1` ? `${ after }:2` : `${ after }:1`;

  assert.ok([`${ before }:1`, `${ after }:1`].includes(model?.id ?? ''));
  assert.ok(confirmation?.kind === 'confirmation');
  assert.deepEqual([confirmation.id, confirmation.confirms], [confirmationId, model?.id]);
  assert.deepEqual(
    [confirmRun.status, confirmRun.stdout, confirmRun.stderr],
    [
      0,
      `recorded confirmation row ${ confirmationId } for decision 1 "the config format" of run `
        + `${ basename(run.state.runDirectory) }\n`,
      '',
    ],
  );
});

// The UTC month of the clock, as a month file names it.
function getMonth(): string {
  return new Date().toISOString().slice(0, 7);
}

// An active run of SESSION_ID started now in a committed repository, through
// the start the afk command makes, so the run index holds it, with a record
// directory that does not exist until the first row.
function startAfkRun(t: TestContext): Run {
  const projectRoot = makeTempRepo(t);
  const dataDir = makeTempDir(t);
  const recordDirectory = join(makeTempDir(t), 'decisions');

  runGit(['commit', '--quiet', '--allow-empty', '--message', 'start'], projectRoot);

  const started = startRun({
    dataDir,
    sessionId: SESSION_ID,
    projectRoot,
    recordDirectory,
    startedAt: new Date().toISOString(),
    hours: 1,
    nestedSessions: true,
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
  const path = getSessionPath(projectRoot, SESSION_ID, time);

  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${ JSON.stringify({ time, prompt }) }\n`);
}

function runProgram(program: string, args: readonly string[]): SpawnSyncReturns<string> {
  return spawnSync('bash', [RUN_SH, program, ...args], {
    encoding: 'utf8',
    timeout: SUBPROCESS_TIMEOUT_MS,
  });
}
