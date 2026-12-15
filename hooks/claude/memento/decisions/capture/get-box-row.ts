import type { BoxForm, BoxRow } from '../../../shared/decisions/store/decision-row-kinds.ts';
import type { AnsweredQuestion } from './parse-box-call.ts';

// Claude Code's own marker of the option the model recommends, at the end of
// its label (the AskUserQuestion tool's description). A label marked any
// other way counts as no recommendation.
export const RECOMMENDED_MARKER = '(Recommended)';

// How the tool joins the labels of a multi-select answer into one string.
const LABEL_SEPARATOR = ', ';

// The fields of a box row that come from the answered question.
export type BoxAnswerFields = Omit<BoxRow, 'id' | 'n' | 'time' | 'project' | 'session' | 'origin'>;

// A single-select answer is one label, a multi-select answer a list of
// labels, even of one; either may be the person's own text instead.
type Answer =
  | { readonly kind: 'label'; readonly label: string }
  | { readonly kind: 'labels'; readonly labels: readonly string[] }
  | { readonly kind: 'text'; readonly text: string };

// The box row's fields for one answered question: the labels marked
// recommended, the answer as a label, the labels of a multi-select or the
// person's text, and its form (I1). An answer that is no label, or for a
// multi-select no set of distinct labels joined by ", ", is the person's
// own text, so a multi-select answer that mixes labels with typed text is
// written whole as own text. Pure.
export function getBoxRow(answered: AnsweredQuestion): BoxAnswerFields {
  const { box, notes } = answered;
  const labels = box.options.map(({ label }) => label);
  const recommended = labels.filter((label) => label.trimEnd().endsWith(RECOMMENDED_MARKER));
  const answer = box.multiSelect
    ? readMultiSelectAnswer(answered.answer, labels)
    : readSingleSelectAnswer(answered.answer, labels);

  return {
    kind: 'box',
    question: box.question,
    header: box.header,
    options: box.options,
    multiSelect: box.multiSelect,
    recommended,
    answer: getAnswerValue(answer),
    ...(notes === undefined ? {} : { notes }),
    form: getForm(answer, recommended),
  };
}

function readSingleSelectAnswer(text: string, labels: readonly string[]): Answer {
  return labels.includes(text) ? { kind: 'label', label: text } : { kind: 'text', text };
}

function readMultiSelectAnswer(text: string, labels: readonly string[]): Answer {
  const picked = splitLabels(text, labels, []);

  return picked === undefined ? { kind: 'text', text } : { kind: 'labels', labels: picked };
}

// The distinct labels whose join by ", " is the text, tried longest label
// first and backing off when the rest cannot be read, since a label may
// itself hold ", "; undefined when no such labels exist.
function splitLabels(
  text: string,
  labels: readonly string[],
  taken: readonly string[],
): readonly string[] | undefined {
  const free = labels
    .filter((label) => !taken.includes(label))
    .toSorted((first, second) => second.length - first.length);

  for (const label of free) {
    if (text === label) {
      return [label];
    }

    const start = `${ label }${ LABEL_SEPARATOR }`;
    const rest = text.startsWith(start)
      ? splitLabels(text.slice(start.length), labels, [...taken, label])
      : undefined;

    if (rest !== undefined) {
      return [label, ...rest];
    }
  }

  return undefined;
}

function getAnswerValue(answer: Answer): string | readonly string[] {
  switch (answer.kind) {
    case 'label':
      return answer.label;
    case 'labels':
      return answer.labels;
    case 'text':
      return answer.text;
  }
}

function getForm(answer: Answer, recommended: readonly string[]): BoxForm {
  if (answer.kind === 'text') {
    return 'own-text';
  }

  if (recommended.length === 0) {
    return 'no-recommendation';
  }

  return tookRecommendation(answer, recommended) ? 'took-recommended' : 'other-option';
}

// A single-select pick took the recommendation when its label is one of the
// recommended ones, since one pick cannot take several; a multi-select pick
// when its labels are the recommended ones.
function tookRecommendation(
  pick: Exclude<Answer, { readonly kind: 'text' }>,
  recommended: readonly string[],
): boolean {
  switch (pick.kind) {
    case 'label':
      return recommended.includes(pick.label);
    case 'labels':
      return isSameSet(pick.labels, recommended);
  }
}

function isSameSet(first: readonly string[], second: readonly string[]): boolean {
  return first.length === second.length && first.every((label) => second.includes(label));
}
