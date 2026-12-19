import { isAbsolute } from 'node:path';
import { getFirstLine } from '../../../../shared/get-first-line.ts';
import { appendDecisionRow } from '../../../../shared/decisions/append-decision-row.ts';
import { isLeft } from '../../../../shared/decisions/is-left.ts';
import { getMemoryDirectory } from '../../../../shared/memory/get-memory-directory.ts';
import { formatRunCommand, RUN_SH } from '../../../../shared/shell/format-run-command.ts';
import { formatCode, LINE_BREAK } from '../../../shared/afk/report/format-code.ts';
import { NO_CONFIG_DIRECTORY } from '../../../shared/decisions/store/get-record-directory.ts';
import { getRulesDirectories } from '../../../shared/decisions/store/get-rules-directories.ts';
import { readSorting } from '../../memory/sorting/read-sorting.ts';
import { type BoxAnswerFields, getBoxRow } from './get-box-row.ts';
import { parseBoxCall } from './parse-box-call.ts';

export interface Input {
  readonly stdinText: string;
  // CLAUDE_PROJECT_DIR, the directory the session was opened in, which each
  // row names as its project.
  readonly projectRoot: string | undefined;
  // The person's record of decisions, resolved by the hook itself.
  readonly recordDirectory: string | undefined;
  // The state directory taken from CLAUDE_PLUGIN_DATA, which the record
  // command is given; undefined when it is not set or cannot be taken.
  readonly dataDir: string | undefined;
  readonly time: string;
}

export type Outcome =
  | { readonly kind: 'silence' }
  | { readonly kind: 'output'; readonly json: string }
  | { readonly kind: 'failure'; readonly detail: string };

export const NOT_WRITTEN = 'the box answer is not written to the decision record';

const EVENT = 'PostToolUse';
const RECORD = 'claude/memento/decisions/record';
const REINSTALL = 'reinstall the plugin';

interface WrittenRow {
  readonly row: BoxAnswerFields;
  readonly id: string;
}

// Writes one box row to the person's record for each question of the box in
// stdin the person answered, all timed at the input's time, whatever mode the
// session is in. When an answer left the recommendation, by another option
// or by the person's own text while one was recommended, the output asks the
// main agent to record its lesson with the record command, which it names,
// since a session switched off names none at its start, and gives the
// sorting text. Silence: a call with no answer, such as a refused box, and
// a left answer when the command cannot be named, with no data directory or
// with a directory that holds a line break, which a code span would print as
// a space. Failure, with nothing written: stdin it cannot read, no absolute
// project root, no record directory, a record it cannot write. Failure after
// the rows are written: a sorting text it cannot read. Limit: a write that
// fails after another question's row was written leaves that row, which the
// failure names, and asks for no lesson from it.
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
  const { dataDir } = input;

  if (
    left.length === 0 || dataDir === undefined
    || [RUN_SH, dataDir, projectRoot, recordDirectory].some((path) => LINE_BREAK.test(path))
  ) {
    return { kind: 'silence' };
  }

  const sorting = readSorting({
    memory: getMemoryDirectory(projectRoot),
    personRules: getRulesDirectories(recordDirectory, projectRoot).person,
  });

  if (sorting.kind === 'failure') {
    return makeFailure(`${ sorting.detail }; ${ REINSTALL }`);
  }

  const command = formatCode(formatRunCommand(
    RECORD, [recordDirectory, dataDir, parsed.call.sessionId, projectRoot],
  ));

  return { kind: 'output', json: formatLessonAsk(left, command, sorting.text) };
}

// The PostToolUse output naming each answer that left the recommendation by
// its row, asking for the lesson of each with the command, and the sorting
// text.
function formatLessonAsk(left: readonly WrittenRow[], command: string, sorting: string): string {
  const lines = left.map(({ row, id }) => `The person's answer to "${ row.question }" left your `
    + `recommendation; it is row ${ id } of the person's decision record.`);
  const ask = 'Find the lesson of each such row by the steps below, put it in its one place, '
    + `and record where with ${ command } \`lesson <id> --home `
    + 'nothing|check|repository|work|project|person --reason <why> [--path <file>]`: the homes '
    + 'of steps 1 to 5 in that order, work for a repository lesson kept as a work item, --path '
    + 'for every home but nothing.';

  return JSON.stringify({
    hookSpecificOutput: {
      hookEventName: EVENT,
      additionalContext: [...lines, ask, sorting].join('\n'),
    },
  });
}

// What of the box a failed write left in the record: nothing, or the rows
// written before it, named as the lesson lines name a row.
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

function makeFailure(detail: string): Outcome {
  return { kind: 'failure', detail };
}
