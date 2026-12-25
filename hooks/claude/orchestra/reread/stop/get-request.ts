import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readRunState } from '../../../shared/afk/state/read-run-state.ts';
import { readAgentRows } from '../../report/read-rows.ts';
import { countSessionLines } from '../count-session-lines.ts';
import { getSessionTree } from '../get-session-tree.ts';
import {
  type Baseline, makeBaseline, type Place, readBaseline, setBaseline, writeBaseline,
} from '../read-baseline.ts';

// The size past which ORCH-7 asks for the hunt.
const LINES_LIMIT = 150;
const FINISHER = 'orchestra:finisher';
const CODEX = 'orchestra:codex';
// The description of a launch that builds a slice: `[deep] S3 codex: ...`.
const CODEX_SLICE = /\bS\d+\s+codex:/u;
const TEXT_PATH = join(import.meta.dirname, 'reread.md');
const LINES_MARK = '{lines}';
const MS_PER_SECOND = 1000;

// What a stop says of the turn it ends.
export interface Turn {
  // The ids of the background tasks that run and are no agents.
  readonly others: readonly string[];
  // Whether a Stop hook sent the session back at the stop before.
  readonly isSentBack: boolean;
}

// The text that sends the session back to hunt for the defects of what it
// changed, or undefined when it may end. It is asked once for a change: the
// stop after it counts the hunt as made and starts the next count there.
export function getRequest(place: Place, { others, isSentBack }: Turn): string | undefined {
  const baseline = readBaseline(place);

  if (baseline === undefined) {
    setBaseline(place);

    return undefined;
  }

  const tree = getSessionTree(place.directory, place.env);

  // Another tree than the one counted in says nothing of the change, and half
  // a merge holds what others wrote.
  if (tree?.root !== baseline.root || tree.isUnderWay) {
    return undefined;
  }

  const started = others.filter((id) => !baseline.awaited.includes(id));
  const awaited = [...baseline.awaited, ...started];

  if (hadRun(place, baseline) || (baseline.askedLines !== undefined && isSentBack)) {
    writeBaseline(place, makeBaseline(tree, awaited));

    return undefined;
  }

  // The end of a command may start another turn, so the stop that first finds
  // one waits for it. One that still runs at the next stop, such as a server, does
  // not hold the hunt up again.
  if (started.length > 0) {
    writeBaseline(place, { ...baseline, awaited });

    return undefined;
  }

  if (hasReviewedSlice(place)) {
    return undefined;
  }

  const lines = countSessionLines(tree, baseline);

  // The person broke the hunt off, or it ended at a later stop. What came on
  // top of the change it was asked for is a change of its own.
  if (baseline.askedLines !== undefined && lines - baseline.askedLines <= LINES_LIMIT) {
    writeBaseline(place, makeBaseline(tree, awaited));

    return undefined;
  }

  if (lines <= LINES_LIMIT) {
    return undefined;
  }

  const request = readFileSync(TEXT_PATH, 'utf8').replace(LINES_MARK, String(lines));

  writeBaseline(place, { ...baseline, askedLines: lines });

  return request;
}

// Whether an /afk run is active, or ended since the count began. Its own Stop
// hook speaks at the same stop, and ORCH-7 names the review of a change there.
function hadRun({ dataDirectory, sessionId }: Place, { seconds }: Baseline): boolean {
  const run = readRunState(dataDirectory, sessionId);

  return run.kind === 'invalid' || (run.kind === 'run' && (run.state.endedAt === undefined
    || Date.parse(run.state.endedAt) / MS_PER_SECOND >= seconds));
}

// Whether the session gave a slice of a plan away, to a finisher or to Codex.
// Such a slice has a reviewer of its own.
function hasReviewedSlice({ dataDirectory, sessionId }: Place): boolean {
  return readAgentRows(dataDirectory).some((row) => row.hook === 'launch' && row.allowed
    && row.sessionId === sessionId && (row.subject === FINISHER
      || (row.subject === CODEX && CODEX_SLICE.test(row.description))));
}
