import { isAbsolute } from 'node:path';
import { getFirstLine } from '../../../../shared/get-first-line.ts';
import { appendDecisionRow } from '../../../../shared/decisions/append-decision-row.ts';
import { NO_CONFIG_DIRECTORY } from '../../../shared/decisions/store/get-record-directory.ts';
import { getBoxRow } from './get-box-row.ts';
import { parseBoxCall } from './parse-box-call.ts';

export interface Input {
  readonly stdinText: string;
  // CLAUDE_PROJECT_DIR, the directory the session was opened in, which each
  // row names as its project.
  readonly projectRoot: string | undefined;
  // The person's record of decisions, resolved by the hook itself.
  readonly recordDirectory: string | undefined;
  readonly time: string;
}

export type Outcome =
  | { readonly kind: 'silence' }
  | { readonly kind: 'failure'; readonly detail: string };

export const NOT_WRITTEN = 'the box answer is not written to the decision record';

// Writes one box row to the person's record for each question of the box in
// stdin the person answered, all timed at the input's time, whatever mode the
// session is in, and asks for no lesson, also of an answer that left the
// recommendation. Silence: the rows written, or a call with no answer, such
// as a refused box. Failure, with nothing written: stdin it cannot read, no
// absolute project root, no record directory, a record it cannot write.
// Limit: a write that fails after another question's row was written leaves
// that row, which the failure names.
export function getOutcome(input: Input): Outcome {
  const { projectRoot, recordDirectory } = input;

  // A relative root would resolve against the hook's working directory.
  if (projectRoot === undefined || !isAbsolute(projectRoot)) {
    return makeFailure(`CLAUDE_PROJECT_DIR is not an absolute path; ${ NOT_WRITTEN }`);
  }

  if (recordDirectory === undefined) {
    return makeFailure(`${ NO_CONFIG_DIRECTORY }; ${ NOT_WRITTEN }`);
  }

  const parsed = parseBoxCall(input.stdinText);

  switch (parsed.kind) {
    case 'failure':
      return makeFailure(`${ parsed.reason }; ${ NOT_WRITTEN }`);
    case 'no-answer':
      return { kind: 'silence' };
    case 'call':
      break;
  }

  const base = { project: projectRoot, session: parsed.call.sessionId };
  const written: string[] = [];

  // One row at a time, so a failure can name the rows already written.
  for (const row of parsed.call.answered.map((answered) => getBoxRow(answered))) {
    let id: string;

    try {
      id = appendDecisionRow(recordDirectory, { ...base, ...row }, input.time);
    } catch (error) {
      return makeFailure(
        `cannot write the decision record: ${ getFirstLine(error) }; ${ getWrittenPart(written) }`,
      );
    }

    written.push(id);
  }

  return { kind: 'silence' };
}

// What of the box a failed write left in the record: nothing, or the ids of
// the rows written before it.
function getWrittenPart(written: readonly string[]): string {
  const ids = written.join(', ');

  switch (written.length) {
    case 0:
      return NOT_WRITTEN;
    case 1:
      return `of the box answer only row ${ ids } is written to the decision record`;
    default:
      return `of the box answer only rows ${ ids } are written to the decision record`;
  }
}

function makeFailure(detail: string): Outcome {
  return { kind: 'failure', detail };
}
