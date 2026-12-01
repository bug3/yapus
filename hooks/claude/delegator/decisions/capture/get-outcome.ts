import { isAbsolute } from 'node:path';
import { getFirstLine } from '../../../../shared/get-first-line.ts';
import { getRulesDirectories, type RulesDirectories } from '../record/get-rules-directories.ts';
import { appendDecisionRow } from '../store/append-decision-row.ts';
import { NO_CONFIG_DIRECTORY } from '../store/get-record-directory.ts';
import { type BoxAnswerFields, getBoxRow } from './get-box-row.ts';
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
  | { readonly kind: 'output'; readonly json: string }
  | { readonly kind: 'failure'; readonly detail: string };

export const NOT_WRITTEN = 'the box answer is not written to the decision record';

const EVENT = 'PostToolUse';

interface WrittenRow {
  readonly row: BoxAnswerFields;
  readonly id: string;
}

// Writes one box row to the person's record for each question of the box in
// stdin the person answered, all timed at the input's time, whatever mode the
// session is in. When an answer left the recommendation, by another option
// or by the person's own text while one was recommended, the output asks the
// main agent to propose a rule now. Silence: a call with no answer, such as a
// refused box. Failure, with nothing written: stdin it cannot read, no
// absolute project root, no record directory, a record it cannot write.
// Limit: a write that fails after another question's row was written leaves
// that row, which the failure names, and asks for no rule from it.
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
  const written: WrittenRow[] = [];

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

    written.push({ row, id });
  }

  const left = written.filter(({ row }) => isLeft(row));

  if (left.length === 0) {
    return { kind: 'silence' };
  }

  const rules = getRulesDirectories(recordDirectory, projectRoot);

  return { kind: 'output', json: formatProposal(left, rules) };
}

// The PostToolUse output naming each answer that left the recommendation by
// its row and asking for a rule from them.
function formatProposal(left: readonly WrittenRow[], rules: RulesDirectories): string {
  const lines = left.map(({ row, id }) => `The person's answer to "${ row.question }" left your `
    + `recommendation; it is row ${ id } of the person's decision record.`);

  return JSON.stringify({
    hookSpecificOutput: {
      hookEventName: EVENT,
      additionalContext: [...lines, getProposalLine(rules)].join('\n'),
    },
  });
}

// What of the box a failed write left in the record: nothing, or the rows
// written before it, named as the proposal line names a row.
function getWrittenPart(written: readonly WrittenRow[]): string {
  const ids = written.map(({ id }) => id).join(', ');

  switch (written.length) {
    case 0:
      return NOT_WRITTEN;
    case 1:
      return `of the box answer only row ${ ids } is written to the decision record`;
    default:
      return `of the box answer only rows ${ ids } are written to the decision record`;
  }
}

// Own text with no recommendation shown left none.
function isLeft(row: BoxAnswerFields): boolean {
  switch (row.form) {
    case 'other-option':
      return true;
    case 'own-text':
      return row.recommended.length > 0;
    case 'took-recommended':
    case 'no-recommendation':
      return false;
  }
}

// The line that asks the main agent to propose a rule while the person is
// present: a rule for the project alone only where the project keeps memory
// rules, else one for every project. A copy of the person's command's line in
// decisions/record/apply-decision-request.ts (P-6, the second use).
function getProposalLine(rules: RulesDirectories): string {
  const where = rules.projectExists
    ? `for this project in ${ rules.project } or for every project in ${ rules.person }; `
      + 'say which you propose'
    : `for every project in ${ rules.person }`;

  return `Propose a rule from this to the person now, ${ where }, and write it there when the `
    + 'person accepts.';
}

function makeFailure(detail: string): Outcome {
  return { kind: 'failure', detail };
}
