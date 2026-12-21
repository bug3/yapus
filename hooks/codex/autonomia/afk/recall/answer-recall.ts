import type { Fields } from '../../../../shared/files/read-record.ts';
import { getFirstLine } from '../../../../shared/get-first-line.ts';
import { isRecord } from '../../../../shared/is-record.ts';
import type { Hook } from '../../../session/read-hook.ts';
import { afkPlaces, holdMarker, programEnv } from '../afk-places.ts';
import { readNote } from '../read-note.ts';
import { readSessionRun } from '../read-session-run.ts';
import { type ProgramRun, runProgram } from '../run-program.ts';

// A compaction drops the run text from the context; no other start does.
const COMPACT = 'compact';
// Within the SessionStart hook's timeout of 30 seconds.
const LIMIT_SECONDS = 25;
const SECOND_MS = 1000;
const NOT_GIVEN_BACK = 'the afk run is not given back';

// The answer to a Codex SessionStart: after a compaction of a session whose
// run is active, or whose run state is invalid, Claude Code's afk recall
// program answers from the hook input through hooks/run.sh, with the state
// directory as its plugin data directory, and its context naming the run
// text gets the Codex note again. Another source, no run and an ended run give no
// answer and run nothing. A program that fails throws with its first line.
export function answerRecall(hook: Hook): Fields | undefined {
  const { env, session, initial, input } = hook;

  if (input.source !== COMPACT) {
    return undefined;
  }

  const places = afkPlaces(env);
  const read = readSessionRun(places.stateDir, session);

  if (read.kind === 'none' || read.kind === 'ended') {
    return undefined;
  }

  const release = holdMarker(places, new Date().toISOString());
  let run: ProgramRun;

  try {
    run = runProgram('recall', [], {
      stdin: JSON.stringify(input),
      env: programEnv(env, initial),
      limitMs: LIMIT_SECONDS * SECOND_MS,
    });
  } finally {
    release();
  }

  if (run.kind !== 'exited' || run.status !== 0) {
    throw new Error(getRunFailure(run));
  }

  return parseAnswer(run.stdout);
}

function getRunFailure(run: ProgramRun): string {
  switch (run.kind) {
    case 'exited': {
      const line = getFirstLine(run.stderr);

      return line === ''
        ? `the afk recall program exited with ${ String(run.status) }; ${ NOT_GIVEN_BACK }`
        : line;
    }

    case 'timeout': {
      const limit = `${ String(LIMIT_SECONDS) } seconds`;

      return `the afk recall program did not answer within ${ limit }; ${ NOT_GIVEN_BACK }`;
    }

    case 'missing':
      return `hooks/run.sh or bash cannot be found; ${ NOT_GIVEN_BACK }`;
  }
}

// Keep the pointer the program chose, including its two-root fallback.
function parseAnswer(stdout: string): Fields | undefined {
  if (stdout.trim() === '') {
    return undefined;
  }

  const answer: unknown = JSON.parse(stdout);

  if (!isRecord(answer)) {
    throw new Error(`the afk recall program answered with no JSON object; ${ NOT_GIVEN_BACK }`);
  }

  const output = answer.hookSpecificOutput;

  if (!isRecord(output) || typeof output.additionalContext !== 'string') {
    return answer;
  }

  return {
    ...answer,
    hookSpecificOutput: {
      ...output, additionalContext: `${ output.additionalContext }\n\n${ readNote() }`,
    },
  };
}
