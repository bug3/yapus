import { appendDecisionRow } from '../../shared/decisions/append-decision-row.ts';
import type { BoxForm, BoxOption, BoxRow } from '../../shared/decisions/decision-row-kinds.ts';
import { isLeft } from '../../shared/decisions/is-left.ts';
import type { Fields } from '../../shared/files/read-record.ts';
import { getFirstLine } from '../../shared/get-first-line.ts';
import { isRecord } from '../../shared/is-record.ts';
import { decisionsDirectory } from '../../shared/store/layout/machine-store.ts';
import type { Hook } from '../session/read-hook.ts';
import { logId } from '../session/prompt-proof.ts';
import { askBoxLessons, type LeftBox } from './record-lesson.ts';

export const NO_QUOTE = 'Memento has no typed quote for this question box. Its source remains '
  + 'unverified for the permanent decision record. Do not archive the answer as typed.';

const ORIGIN = 'codex';
// Claude Code's marker of the option the model recommends, at the end of its
// label; the recall text asks Codex's model for the same marker.
const RECOMMENDED_MARKER = '(Recommended)';
// How an answer is joined when it is no single label: the person's own text,
// which may come in several entries.
const ENTRY_SEPARATOR = '\n';

// The fields of a box row that come from the answered question.
type BoxFields = Omit<BoxRow, 'id' | 'n' | 'time' | 'project' | 'session' | 'origin'>;

interface Question {
  readonly id: string;
  readonly question: string;
  readonly header: string;
  readonly options: readonly BoxOption[];
}

// Writes one box row to the person's decision record for each question of
// the answered request_user_input call in the PostToolUse input, timed at
// the time, and returns the text for the main agent: the rows written, that
// a box answer stays no typed quote, and for each answer that left the
// recommendation the ask for its lesson with the sorting text. A call with no
// answer, such as a declined box, writes nothing and gives NO_QUOTE. A write
// that fails names the rows written before it and asks for no lesson.
export function recordBox(hook: Hook, project: string, time: string): string {
  const answered = readBox(hook.input);

  if (answered.length === 0) {
    return NO_QUOTE;
  }

  const directory = decisionsDirectory(hook.home);
  const base = { project, session: logId(hook.session), origin: ORIGIN };
  const written: { readonly id: string; readonly left: boolean; readonly question: string }[] = [];

  for (const row of answered) {
    let id: string;

    try {
      id = appendDecisionRow(directory, { ...base, ...row }, time);
    } catch (error) {
      const before = written.length === 0 ? 'none'
        : written.map((entry) => entry.id).join(', ');

      return `Memento cannot write the box answer to the decision record: ${
        getFirstLine(error) }. Rows written before it: ${ before }. ${ NO_QUOTE }`;
    }

    written.push({ id, left: isLeft(row), question: row.question });
  }

  const left: LeftBox[] = written.filter((entry) => entry.left)
    .map(({ id, question }) => ({ id, question }));

  return [
    `Memento wrote this question box to the decision record as box rows ${
      written.map((entry) => entry.id).join(', ') }. A box answer is no typed quote and stays `
      + 'unverified as approval: record it with no decide, agree or correct.',
    ...askBoxLessons(hook.home, project, left),
  ].join('\n');
}

// The box rows of a request_user_input call, as Codex 0.179.0 hands it to
// PostToolUse (M12): tool_input.questions as the model asked them, each with
// an id, a header, a question and options of a label and a description;
// tool_response a JSON string mapping each id to its answers. M12 saw one
// question answered by one label alone; free text, several questions and a
// declined box were not measured, so the rest is this reading of the same
// shape: one answer that is a label is that label, the other answers beside
// it the person's notes; any other answers are the person's own text. A
// question with no answer, or of another shape, is left out.
function readBox(input: Fields): readonly BoxFields[] {
  const questions = isRecord(input.tool_input) ? input.tool_input.questions : undefined;
  const answers = readAnswers(input.tool_response);

  if (!Array.isArray(questions) || answers === undefined) {
    return [];
  }

  return questions.flatMap((item: unknown): BoxFields[] => {
    const asked = readQuestion(item);
    const entries = asked === undefined ? [] : readEntries(answers[asked.id]);

    if (asked === undefined || entries.length === 0) {
      return [];
    }

    const labels = asked.options.map(({ label }) => label);
    const picks = entries.filter((entry) => labels.includes(entry));
    const notes = entries.filter((entry) => !labels.includes(entry));
    const [pick] = picks;

    if (picks.length !== 1 || pick === undefined) {
      return [makeRow(asked, entries.join(ENTRY_SEPARATOR))];
    }

    return [makeRow(asked, pick, notes.length === 0 ? undefined : notes.join(ENTRY_SEPARATOR))];
  });
}

// The row of one answered question with the labels marked recommended and the
// answer's form, as Claude Code's get-box-row.ts gives a single pick; Codex's
// box has no multi-select. A copy, since no hook of one client imports the
// other's (tests/repository/hook-imports).
function makeRow(asked: Question, answer: string, notes?: string): BoxFields {
  const { question, header, options } = asked;
  const labels = options.map(({ label }) => label);
  const recommended = labels.filter((label) => label.trimEnd().endsWith(RECOMMENDED_MARKER));

  return {
    kind: 'box', question, header, options, multiSelect: false, recommended, answer,
    ...notes === undefined ? {} : { notes },
    form: getForm(answer, labels, recommended),
  };
}

function getForm(
  answer: string,
  labels: readonly string[],
  recommended: readonly string[],
): BoxForm {
  if (!labels.includes(answer)) {
    return 'own-text';
  }

  if (recommended.length === 0) {
    return 'no-recommendation';
  }

  return recommended.includes(answer) ? 'took-recommended' : 'other-option';
}

function readAnswers(response: unknown): Readonly<Record<string, unknown>> | undefined {
  if (typeof response !== 'string') {
    return undefined;
  }

  let parsed: unknown;

  try {
    parsed = JSON.parse(response);
  } catch {
    return undefined;
  }

  return isRecord(parsed) && isRecord(parsed.answers) ? parsed.answers : undefined;
}

function readEntries(answer: unknown): readonly string[] {
  const entries = isRecord(answer) ? answer.answers : undefined;

  return Array.isArray(entries)
    ? entries.filter((entry: unknown): entry is string => typeof entry === 'string'
      && entry.trim() !== '')
    : [];
}

// A question of the box; one with no options asks for the person's own text.
function readQuestion(item: unknown): Question | undefined {
  if (!isRecord(item)) {
    return undefined;
  }

  const { id, header, question } = item;
  const options = item.options ?? [];

  if (typeof id !== 'string' || typeof header !== 'string' || typeof question !== 'string'
    || !Array.isArray(options) || !options.every(isOption)) {
    return undefined;
  }

  return {
    id, question, header,
    options: options.map(({ label, description }) => ({ label, description })),
  };
}

function isOption(value: unknown): value is BoxOption {
  return isRecord(value) && typeof value.label === 'string'
    && typeof value.description === 'string';
}
