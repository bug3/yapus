import type { DecisionRecordRow } from '../../../../shared/decisions/decision-row-kinds.ts';
import {
  classifyDecisions,
  SEARCH_CLASSES,
  type ShownDecision,
} from './classify-decisions.ts';
import { foldWords } from './fold-words.ts';

// A shown decision and its place among the record's shown rows.
interface Found {
  readonly decision: ShownDecision;
  readonly index: number;
}

// The rows of the record that a search shows for groups of words, the
// strongest class first, then the rows of the project first, then the newest
// first, rows of one time in the record's reverse order. A row matches when
// every word of at least one group starts a word of its question, header,
// options, answer, choice or quote, a model row's subject counted as its
// question and a correction also matched by the rows it stands in place of;
// words compare as foldWords folds them. A group with no word matches no row.
// Reads nothing and writes nothing.
export function searchDecisions(
  rows: readonly DecisionRecordRow[],
  groups: readonly string[],
  project: string,
): ShownDecision[] {
  const foldedGroups = groups.map((group) => foldWords(group)).filter((words) => words.length > 0);

  return classifyDecisions(rows)
    .map((decision, index) => ({ decision, index }))
    .filter(({ decision }) => matchesAnyGroup(getWords(decision), foldedGroups))
    .sort((left, right) => compareFound(left, right, project))
    .map(({ decision }) => decision);
}

// The first difference of class, project, time and place in the record.
function compareFound(left: Found, right: Found, project: string): number {
  const differences = [
    compareClass(left.decision, right.decision),
    compareProject(left.decision, right.decision, project),
    compareTime(left.decision, right.decision),
    right.index - left.index,
  ];

  return differences.find((difference) => difference !== 0) ?? 0;
}

function matchesAnyGroup(
  words: readonly string[],
  groups: readonly (readonly string[])[],
): boolean {
  return groups.some((group) =>
    group.every((start) => words.some((word) => word.startsWith(start))));
}

function getWords(decision: ShownDecision): string[] {
  return [decision.row, ...decision.corrected]
    .flatMap((row) => getTexts(row))
    .flatMap((text) => foldWords(text));
}

function getTexts(row: DecisionRecordRow): string[] {
  switch (row.kind) {
    case 'box':
      return [
        row.question,
        row.header,
        ...row.options.flatMap(({ label, description }) => [label, description]),
        ...(typeof row.answer === 'string' ? [row.answer] : row.answer),
      ];
    case 'typed':
      return [row.question, row.choice, row.quote];
    case 'correction':
      return [row.question ?? '', row.choice, row.quote];
    case 'agreement':
      return [row.choice, row.quote];
    case 'confirmation':
    case 'lesson':
      return [];
    case 'model':
      return [row.question ?? '', row.subject, row.choice];
  }
}

function compareClass(left: ShownDecision, right: ShownDecision): number {
  return SEARCH_CLASSES.indexOf(left.searchClass) - SEARCH_CLASSES.indexOf(right.searchClass);
}

function compareProject(left: ShownDecision, right: ShownDecision, project: string): number {
  return Number(right.row.project === project) - Number(left.row.project === project);
}

function compareTime(left: ShownDecision, right: ShownDecision): number {
  return Date.parse(right.row.time) - Date.parse(left.row.time);
}
