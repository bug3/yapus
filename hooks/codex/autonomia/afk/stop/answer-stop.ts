import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Fields } from '../../../../shared/files/read-record.ts';
import { formatMessage } from '../../../../shared/format-message.ts';
import { getFirstLine } from '../../../../shared/get-first-line.ts';
import { isRecord } from '../../../../shared/is-record.ts';
import type { Hook } from '../../../session/read-hook.ts';
import { type AfkPlaces, afkPlaces, holdMarker, programEnv } from '../afk-places.ts';
import { clearStaleMarker } from '../mark-repository.ts';
import { prepareStopRun } from '../read-session-run.ts';
import { type ProgramRun, runProgram } from '../run-program.ts';
import { syncLaunches } from '../sync-launches.ts';
import { skipJudges } from './skip-judges.ts';

const PROGRAM = 'autonomia afk stop';
// A minute under the Stop hook's timeout of 3600 seconds, so the fallback
// answers before Codex cuts the hook.
const LIMIT_SECONDS = 3540;
const SECOND_MS = 1000;
// The file the program's errors go to and the count of fallback blocks in a
// row, in the plugin data directory, as Claude Code's registered command
// keeps them (plugins/autonomia/hooks/hooks.json); the program sets the count
// to 0 each time it runs.
const ERRORS = 'afk-stop-errors.log';
const FALLBACKS = 'afk-stop-fallbacks';
const COUNTS_BELOW_LIMIT = ['0', '1', '2'];
const MISSING = 'ENOENT';

// The answer to a Codex Stop: while the session's run is active, Claude
// Code's afk stop program judges the stop from the hook input with no
// background task, through hooks/run.sh, with the state directory as its
// plugin data directory, and its answer skips judge launches; stderr goes to
// the error log. A failure to run it blocks with Claude Code's fallback, at
// most 3 stops in a row, and passes after. After every stop of a session that
// holds a run, the repository marker is cleared when its run has ended or is
// past its deadline. With no run, or an invalid one, nothing runs and the
// stop passes. Every failure passes the stop with no output, its first line
// in the error log, since Codex takes a Stop that fails as a continuation
// with no cap.
export function answerStop(hook: Hook): Fields | undefined {
  try {
    return judgeStop(hook);
  } catch (error) {
    noteError(hook.env, `the stop could not be judged: ${ getFirstLine(error) }; `
      + 'the stop is let through');

    return undefined;
  }
}

function judgeStop(hook: Hook): Fields | undefined {
  const { env, session } = hook;
  const places = afkPlaces(env);
  const read = prepareStopRun(places.stateDir, session);

  if (read.kind !== 'active' && read.kind !== 'ended') {
    return undefined;
  }

  const answer = read.kind === 'active'
    ? runStop(hook, places, read.run.runDirectory)
    : undefined;

  attempt(env, 'the repository marker could not be cleared', () => {
    clearStaleMarker(read.run.workRoot, env, new Date().toISOString());
  });

  return answer;
}

function runStop(
  hook: Hook,
  places: AfkPlaces,
  runDirectory: string,
): Fields | undefined {
  const { env, initial, input } = hook;

  syncLaunches(hook, places.stateDir);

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
    const answer = parseAnswer(run.stdout);

    return answer === undefined ? undefined : skipJudges(answer, hook, {
      stateDir: places.stateDir, runDirectory,
    });
  }

  noteError(env, getRunFailure(run));

  return getFallback(places.stateDir);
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

// Claude Code's fallback block, counted in the plugin data directory: a count
// that cannot be read, is past the limit or cannot be written passes.
function getFallback(stateDir: string): Fields | undefined {
  const count = join(stateDir, FALLBACKS);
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

// Runs the action; a failure goes to the error log, not to the answer.
function attempt(env: NodeJS.ProcessEnv, failure: string, action: () => void): void {
  try {
    action();
  } catch (error) {
    noteError(env, `${ failure }: ${ getFirstLine(error) }`);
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
