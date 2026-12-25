import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readRunState } from '../../../shared/afk/state/read-run-state.ts';
import { readAgentRows } from '../../report/read-rows.ts';
import { countSessionLines } from '../count-session-lines.ts';
import { getSessionTree } from '../get-session-tree.ts';
import {
  type Baseline, type Place, readBaseline, setBaseline, writeBaseline,
} from '../read-baseline.ts';

// The size past which ORCH-7 asks for the hunt.
const LINES_LIMIT = 150;
const FINISHER = 'orchestra:finisher';
const TEXT_PATH = join(import.meta.dirname, 'reread.md');
const LINES_MARK = '{lines}';
const MS_PER_SECOND = 1000;

// The text that sends the session back to hunt for the defects of what it
// changed, or undefined when it may end. It is asked once for a change: the
// stop after it counts the hunt as made and starts the next count there.
export function getRequest(place: Place): string | undefined {
  const baseline = readBaseline(place);

  if (baseline === undefined || baseline.isAsked || hadRun(place, baseline)) {
    setBaseline(place);

    return undefined;
  }

  const tree = getSessionTree(place.directory, place.env);

  // Another tree than the one counted in says nothing of the change, and half
  // a merge holds what others wrote.
  if (tree?.root !== baseline.root || tree.isUnderWay) {
    return undefined;
  }

  const lines = countSessionLines(tree, baseline);

  if (lines <= LINES_LIMIT || hasFinisher(place)) {
    return undefined;
  }

  const request = readFileSync(TEXT_PATH, 'utf8').replace(LINES_MARK, String(lines));

  writeBaseline(place, { ...baseline, isAsked: true });

  return request;
}

// Whether an /afk run is active, or ended since the count began. Its own Stop
// hook speaks at the same stop, and ORCH-7 names the review of a change there.
function hadRun({ dataDirectory, sessionId }: Place, { seconds }: Baseline): boolean {
  const run = readRunState(dataDirectory, sessionId);

  return run.kind === 'invalid' || (run.kind === 'run' && (run.state.endedAt === undefined
    || Date.parse(run.state.endedAt) / MS_PER_SECOND >= seconds));
}

// The slices of a plan have a reviewer of their own.
function hasFinisher({ dataDirectory, sessionId }: Place): boolean {
  return readAgentRows(dataDirectory).some((row) => row.hook === 'launch' && row.allowed
    && row.sessionId === sessionId && row.subject === FINISHER);
}
