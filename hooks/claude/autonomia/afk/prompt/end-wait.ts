import { getFirstLine } from '../../../../shared/get-first-line.ts';
import { NOTIFICATION_TAG } from '../../../shared/remember/get-outcome.ts';
import { appendRunRow } from '../record/append-run-row.ts';
import { getLiveAsks } from '../record/get-live-asks.ts';
import { readRunRows } from '../../../shared/afk/record/read-run-rows.ts';
import { readRunState } from '../../../shared/afk/state/read-run-state.ts';

// A prompt that is not an /afk prompt, as UserPromptSubmit reports it.
export interface Submitted {
  readonly sessionId: string;
  readonly prompt: string;
  readonly time: string;
}

// ended: a reply row now ends every live ask; none: the session has no active
// run with a live ask, or the prompt is a subagent's report.
export type EndedWait =
  | { readonly kind: 'ended' }
  | { readonly kind: 'none' }
  | { readonly kind: 'failure'; readonly detail: string };

const NOT_ENDED = 'the afk run\'s wait does not end';

// Ends the wait of the session's active afk run at the prompt: appends a reply
// row, timed at the prompt's time, to the run's record while a live ask
// waits. A subagent's report ends no wait; any other prompt does, a turn
// Claude Code starts by itself among them, since the payload does not tell it
// from a typed line. With no data dir, no run state or an ended run, nothing
// is read further; with no ask row after the record's last reply row and its
// last revision row (getLiveAsks), nothing is written. A run state that is
// not one, or a record that cannot be read or written, is a failure naming
// it; a run state file that exists but cannot be read throws, as readRunState
// does.
export function endWait(dataDir: string | undefined, submitted: Submitted): EndedWait {
  if (dataDir === undefined || dataDir === '' || submitted.prompt.startsWith(NOTIFICATION_TAG)) {
    return { kind: 'none' };
  }

  const read = readRunState(dataDir, submitted.sessionId);

  if (read.kind === 'invalid') {
    return { kind: 'failure', detail: `${ read.path } is not a run state; ${ NOT_ENDED }` };
  }

  if (read.kind === 'absent' || read.state.endedAt !== undefined) {
    return { kind: 'none' };
  }

  const { runDirectory } = read.state;

  try {
    if (getLiveAsks(readRunRows(runDirectory)).length === 0) {
      return { kind: 'none' };
    }

    appendRunRow(runDirectory, { kind: 'reply' }, submitted.time);
  } catch (error) {
    const detail = `cannot write a reply row in ${ runDirectory }: ${ getFirstLine(error) }`;

    return { kind: 'failure', detail: `${ detail }; ${ NOT_ENDED }` };
  }

  return { kind: 'ended' };
}
