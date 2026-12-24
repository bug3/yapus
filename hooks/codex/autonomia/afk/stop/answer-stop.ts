import { appendFileSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Fields } from '../../../../shared/files/read-record.ts';
import { formatMessage } from '../../../../shared/format-message.ts';
import { getFirstLine } from '../../../../shared/get-first-line.ts';
import { isRecord } from '../../../../shared/is-record.ts';
import { getSettingPath } from '../../../../shared/settings/resolve-setting.ts';
import type { Hook } from '../../../session/read-hook.ts';
import {
  type AfkPlaces, afkPlaces, holdMarker, programEnv, withMarkerLock,
} from '../afk-places.ts';
import { unmarkRepository } from '../mark-repository.ts';
import {
  readSessionRun, type SessionRun, type SessionRunState, withPreparedRun,
} from '../read-session-run.ts';
import { type ProgramRun, runProgram } from '../run-program.ts';
import { syncDecisions } from '../records/sync-decisions.ts';
import { syncLaunches } from '../records/sync-launches.ts';
import { syncVerdicts } from '../records/sync-verdicts.ts';
import { skipJudges } from './skip-judges.ts';

const PROGRAM = 'autonomia afk stop';
// A minute under the Stop hook's timeout of 3600 seconds, so the fallback
// answers before Codex cuts the hook.
const LIMIT_SECONDS = 3540;
const SECOND_MS = 1000;
// The imported program clears its profile counter before it judges a Stop.
const ERRORS = 'afk-stop-errors.log';
const FALLBACKS = 'stop-fallbacks';
const COUNTS_BELOW_LIMIT: readonly string[] = ['0', '1', '2'];
const MISSING = 'ENOENT';

// The answer to a Codex Stop: while the session's run is active, Claude
// Code's afk stop program judges the stop from the hook input with no
// background task, through hooks/run.sh, with the state directory as its
// plugin data directory, and its answer skips direction reviews; stderr goes to
// the error log. A failure to run it blocks with Claude Code's fallback, at
// most 3 stops in a row, and passes after. After every stop of a session that
// holds a run, the repository marker is cleared when its run has ended or is
// past its deadline. With no run, or an invalid one, nothing runs and the
// stop passes. Every failure passes the stop with no output, its first line
// in the error log, since Codex takes a Stop that fails as a continuation
// with no cap.
export function answerStop(hook: Hook): Fields | undefined {
  try {
    const places = afkPlaces(hook.env);

    return withPreparedRun(places.stateDir, hook.session, (read) => judgeStop(hook, places, read));
  } catch (error) {
    noteError(hook.env, `the stop could not be judged: ${ getFirstLine(error) }; `
      + 'the stop is let through');

    return undefined;
  }
}

function judgeStop(hook: Hook, places: AfkPlaces, read: SessionRunState): Fields | undefined {
  const { env, session } = hook;

  if (read.kind !== 'active' && read.kind !== 'ended') {
    return undefined;
  }

  const { warning } = syncDecisions(hook, read.run);

  if (warning !== undefined) {
    noteError(env, warning);
  }

  const answer = read.kind === 'active'
    ? runStop(hook, places, read.run)
    : undefined;

  attempt(env, 'the repository marker could not be cleared', () => {
    const after = readSessionRun(places.stateDir, session);

    if (after.kind === 'ended' || Date.now() > Date.parse(read.run.deadline)) {
      unmarkRepository(read.run.workRoot, env, { session, id: read.run.runId });
    }
  });

  if (warning === undefined) {
    return answer;
  }

  const notice = typeof answer?.systemMessage === 'string' ? answer.systemMessage : '';

  return { ...answer, systemMessage: [notice, warning].filter((line) => line !== '').join('\n') };
}

function runStop(
  hook: Hook,
  places: AfkPlaces,
  state: SessionRun,
): Fields | undefined {
  const { env, initial, input } = hook;
  const count = getSettingPath(places.stateDir, {
    plugin: 'autonomia', name: `${ state.runId }_${ FALLBACKS }`,
  }, hook.session);

  const jobs = syncLaunches(hook, places.stateDir);

  const syncFailure = attempt(env, 'review verdicts could not be recorded', () => {
    syncVerdicts(hook, state.runId, jobs);
  });

  const release = holdMarker(places, new Date().toISOString());
  let run: ProgramRun;

  try {
    run = runProgram('stop', [], {
      stdin: JSON.stringify({ ...input, background_tasks: [] }),
      env: programEnv(env, initial),
      limitMs: LIMIT_SECONDS * SECOND_MS,
    });
  } finally {
    attempt(env, 'the afk-active marker could not be released', release);
  }

  if (run.kind === 'exited' && run.stderr !== '') {
    attempt(env, 'the program\'s errors could not be logged', () => {
      appendFileSync(join(places.stateDir, ERRORS), run.stderr);
    });
  }

  if (run.kind === 'exited' && run.status === 0) {
    const parsed = parseAnswer(run.stdout);
    const answer = parsed === undefined ? undefined : skipJudges(parsed, hook, {
      stateDir: places.stateDir, state, jobs, syncFailure,
    });

    attempt(env, 'the fallback counter could not be cleared', () => {
      withMarkerLock(count, () => {
        rmSync(count, { force: true });
      });
    });

    return answer;
  }

  noteError(env, getRunFailure(run));

  return withMarkerLock(count, () => {
    const current = readSessionRun(places.stateDir, hook.session);

    return current.kind === 'active' && current.run.runId === state.runId
      && Date.now() <= Date.parse(current.run.deadline) ? getFallback(places.stateDir, count)
      : undefined;
  });
}

// The program's answer on stdout: none, or a JSON object passed as it is.
function parseAnswer(stdout: string): Fields | undefined {
  if (stdout.trim() === '') {
    return undefined;
  }

  const answer: unknown = JSON.parse(stdout);

  if (!isRecord(answer)) {
    throw new Error('the afk stop program answered with no JSON object');
  }

  return answer;
}

function getRunFailure(run: ProgramRun): string {
  switch (run.kind) {
    case 'exited':
      return `the program exited with ${ String(run.status) }`;
    case 'timeout':
      return `the program did not finish within ${ String(LIMIT_SECONDS) } seconds`;
    case 'missing':
      return 'hooks/run.sh or bash cannot be found';
  }
}

// Claude Code's fallback block, counted per run: a count
// that cannot be read, is past the limit or cannot be written passes.
function getFallback(stateDir: string, count: string): Fields | undefined {
  const done = readCount(count);

  if (done === undefined || !COUNTS_BELOW_LIMIT.includes(done)) {
    return undefined;
  }

  try {
    writeFileSync(count, `${ String(Number(done) + 1) }\n`);
  } catch {
    return undefined;
  }

  return {
    decision: 'block',
    reason: `the afk stop hook could not run; its error is in ${ join(stateDir, ERRORS) }. `
      + 'The run goes on: run the finish check of the run text as your next step and go on '
      + 'with the work.',
  };
}

// The count's text, 0 with no file, undefined when it cannot be read.
function readCount(path: string): string | undefined {
  try {
    return readFileSync(path, 'utf8').trim();
  } catch (error) {
    return error instanceof Error && 'code' in error && error.code === MISSING ? '0' : undefined;
  }
}

// Log a failure and return its cause to callers that can act on it.
function attempt(env: NodeJS.ProcessEnv, failure: string, action: () => void): string | undefined {
  try {
    action();

    return undefined;
  } catch (error) {
    const cause = `${ failure }: ${ getFirstLine(error) }`;

    noteError(env, cause);

    return cause;
  }
}

// Writes one line to the error log; a line that cannot be written is lost.
function noteError(env: NodeJS.ProcessEnv, detail: string): void {
  try {
    appendFileSync(join(afkPlaces(env).stateDir, ERRORS), `${ formatMessage(PROGRAM, detail) }\n`);
  } catch {
    // Nothing is left to tell: the stop passes all the same.
  }
}
