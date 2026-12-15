import { isRecord } from '../../../../shared/is-record.ts';
import { appendRunRow } from '../record/append-run-row.ts';

// Writes a question row for each question of an AskUserQuestion call, with
// its text and the labels of its options, timed at the ISO time, and returns
// their numbers in the order of the questions. An input with no question in
// the tool's form gets one row holding the input as JSON, so the decision
// that answers it still has a row to name.
export function recordQuestions(
  runDirectory: string,
  input: Readonly<Record<string, unknown>>,
  time: string,
): readonly number[] {
  const { questions } = input;
  const read = Array.isArray(questions) ? questions.filter(isRecord).map(readQuestion) : [];
  const asked = read.length === 0 ? [{ text: JSON.stringify(input), options: [] }] : read;

  return asked.map(({ text, options }) => appendRunRow(
    runDirectory,
    { kind: 'question', text, options },
    time,
  ));
}

function readQuestion(question: Readonly<Record<string, unknown>>): {
  readonly text: string;
  readonly options: readonly string[];
} {
  const { options } = question;
  const labels = Array.isArray(options)
    ? options.filter(isRecord).map(({ label }) => label)
      .filter((label) => typeof label === 'string')
    : [];

  return {
    text: typeof question.question === 'string' ? question.question : '',
    options: labels,
  };
}
