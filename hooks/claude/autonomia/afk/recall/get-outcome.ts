import { relative } from 'node:path';
import { readRunState } from '../../../shared/afk/state/read-run-state.ts';
import { parseStart } from '../../../shared/recall/parse-start.ts';
import { followRun } from './follow-run.ts';
import { getPointer, type Pointer, POINTER_PATH } from './get-pointer.ts';

export interface Input {
  readonly stdinText: string;
  // The state directory taken from CLAUDE_PLUGIN_DATA.
  readonly dataDir: string | undefined;
  readonly time: string;
}

export type Outcome =
  | { readonly kind: 'output'; readonly json: string }
  | { readonly kind: 'silence' }
  | { readonly kind: 'failure'; readonly detail: string };

// A compaction drops the run text from the context.
const COMPACT = 'compact';
// The starts at which Claude Code can go on with a session under a new id.
const CONTINUING: readonly string[] = ['fork', 'resume'];
const NOT_GIVEN_BACK = 'the afk run is not given back';

// The SessionStart output that gives an active run's pointer back after a
// compaction or when the session goes on with an earlier session's run under
// a new id (followRun), or why it cannot: its run directory relative to the
// project root, or absolute when the run's work root is another directory and
// the pointer fits. Another source, no data dir, no run and an ended run are
// silence, whatever orchestra's mode.
export async function getOutcome({ stdinText, dataDir, time }: Input): Promise<Outcome> {
  const parsed = parseStart(stdinText);

  if (parsed.kind === 'failure') {
    return makeFailure(`${ parsed.reason }; ${ NOT_GIVEN_BACK }`);
  }

  const { sessionId, source, transcriptPath } = parsed.start;

  // The start of a run writes its state in the data dir, so with none there
  // is no run.
  if (dataDir === undefined || dataDir === '') {
    return { kind: 'silence' };
  }

  const isFollowing = CONTINUING.includes(source) && transcriptPath !== undefined
    && await followRun(dataDir, { sessionId, transcriptPath, time });

  if (source !== COMPACT && !isFollowing) {
    return { kind: 'silence' };
  }

  const read = readRunState(dataDir, sessionId);

  if (read.kind === 'absent') {
    return { kind: 'silence' };
  }

  if (read.kind === 'invalid') {
    return makeFailure(`${ read.path } is not a run state; ${ NOT_GIVEN_BACK }`);
  }

  if (read.state.endedAt !== undefined) {
    return { kind: 'silence' };
  }

  const { projectRoot, workRoot, runDirectory } = read.state;
  const relativeDirectory = relative(projectRoot, runDirectory);
  const pointer = workRoot === projectRoot
    ? getPointer(POINTER_PATH, relativeDirectory)
    : getTwoRootPointer(runDirectory, relativeDirectory);

  if (pointer.kind === 'failure') {
    return makeFailure(`${ pointer.detail }; ${ NOT_GIVEN_BACK }`);
  }

  const hookSpecificOutput = { hookEventName: 'SessionStart', additionalContext: pointer.text };

  return { kind: 'output', json: JSON.stringify({ hookSpecificOutput }) };
}

// A run whose work root is another directory names its files by absolute
// path; one too long for the pointer gives them under the project root, as a
// run with one root does.
function getTwoRootPointer(runDirectory: string, relativeDirectory: string): Pointer {
  const absolute = getPointer(POINTER_PATH, runDirectory);

  return absolute.kind === 'failure' ? getPointer(POINTER_PATH, relativeDirectory) : absolute;
}

function makeFailure(detail: string): Outcome {
  return { kind: 'failure', detail };
}
