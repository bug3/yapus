import { basename } from 'node:path';
import { getFirstLine } from '../../../../shared/get-first-line.ts';
import { appendDecisionRow } from '../../../shared/decisions/store/append-decision-row.ts';
import type { RunState } from '../../../shared/afk/state/read-run-state.ts';
import type { DecisionRow } from '../state/run-row-kinds.ts';

// The person's record row of a run decision: its id, or why it was not
// written.
export type ModelRowWrite =
  | { readonly kind: 'written'; readonly id: string }
  | { readonly kind: 'failure'; readonly cause: string };

// The state of a run that names the person's decision record directory.
export type RecordingRunState = RunState & { readonly recordDirectory: string };

// The run directory's name is <DD>T<HH-MM-SS>Z_<sessionId> (getRunDirectory),
// and a session id holds no '_'.
const SESSION_SEPARATOR = '_';

// Writes the run's decision row as the model's, unconfirmed, into the
// person's decision record directory the run state names, at the row's time:
// the run's project, its session, the run id, the row's number, its subject,
// choice, reason and source, and the text of the question row it answers
// when it answers one.
// The person's command finds the row by the run id, the row's number and the
// session id. Never throws: a record that cannot be written is a failure
// with its cause.
export function recordModelRow(
  state: RecordingRunState,
  row: DecisionRow,
  question: string | undefined,
): ModelRowWrite {
  const { recordDirectory, projectRoot, runDirectory, runId } = state;
  const name = basename(runDirectory);
  const session = name.slice(name.indexOf(SESSION_SEPARATOR) + 1);

  try {
    const id = appendDecisionRow(recordDirectory, {
      kind: 'model',
      project: projectRoot,
      session,
      run: runId,
      runRow: row.n,
      subject: row.subject,
      choice: row.choice,
      reason: row.reason,
      source: row.source,
      ...(question === undefined ? {} : { question }),
    }, row.time);

    return { kind: 'written', id };
  } catch (error) {
    return {
      kind: 'failure',
      cause: `cannot write the decision record in ${ recordDirectory }: ${ getFirstLine(error) }`,
    };
  }
}
