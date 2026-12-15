import { join } from 'node:path';

// The file in the run directory that holds the run text the start printed,
// for the main agent to read again after a compaction.
const RUN_TEXT_FILE = 'run.md';

// The run text's path in runDirectory, as the caller gives the run directory.
// Apart from the run text's formatter, so the recall after a compaction does
// not load what the start of a run needs.
export function getRunTextPath(runDirectory: string): string {
  return join(runDirectory, RUN_TEXT_FILE);
}
