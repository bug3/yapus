import type {
  BoxForm,
  ConfirmationRow,
  DecisionRecordRow,
} from '../store/decision-row-kinds.ts';

// The classes a search shows, strongest first: the person's corrections;
// answers that left the shown recommendation or were the person's own words;
// picks with no recommendation shown; last, answers that took the shown
// recommendation, which say little.
export const SEARCH_CLASSES = ['correction', 'dissent', 'pick', 'weak'] as const;

export type SearchClass = (typeof SEARCH_CLASSES)[number];

// A row a search may show: a confirmation is shown through the model row it
// confirms.
export type ShownRow = Exclude<DecisionRecordRow, ConfirmationRow>;

// A row a search may show, its class, and, for a correction, the rows it
// stands in place of, the row it names first and then the rows that row
// names in turn.
export interface ShownDecision {
  readonly row: ShownRow;
  readonly searchClass: SearchClass;
  readonly corrected: readonly DecisionRecordRow[];
}

// Every row a search may show, in the record's order, with its class. A
// model row is shown only once the person confirmed it, as a weak answer,
// since the person saw the model's choice and kept it. A row a correction
// names is not shown: the correction stands in its place.
export function classifyDecisions(rows: readonly DecisionRecordRow[]): ShownDecision[] {
  const byId = new Map(rows.map((row) => [row.id, row]));
  const correctedIds = new Set(rows.flatMap((row) =>
    (row.kind === 'correction' && row.corrects !== undefined ? [row.corrects] : [])));
  const confirmedIds = new Set(rows.flatMap((row) =>
    (row.kind === 'confirmation' ? [row.confirms] : [])));

  return rows.flatMap((row) => {
    if (row.kind === 'confirmation' || correctedIds.has(row.id)) {
      return [];
    }

    const searchClass = getSearchClass(row, confirmedIds);

    return searchClass === undefined
      ? []
      : [{ row, searchClass, corrected: getCorrected(row, byId) }];
  });
}

function getSearchClass(
  row: ShownRow,
  confirmedIds: ReadonlySet<string>,
): SearchClass | undefined {
  switch (row.kind) {
    case 'correction':
      return 'correction';
    case 'typed':
      return 'dissent';
    case 'box':
      return getBoxClass(row.form);
    case 'model':
      return confirmedIds.has(row.id) ? 'weak' : undefined;
  }
}

function getBoxClass(form: BoxForm): SearchClass {
  switch (form) {
    case 'other-option':
    case 'own-text':
      return 'dissent';
    case 'no-recommendation':
      return 'pick';
    case 'took-recommended':
      return 'weak';
  }
}

// The rows a correction stands in place of, following each one's own
// correction link; a link to a row the record does not hold, or back to a
// row already met, ends the chain.
function getCorrected(
  row: ShownRow,
  byId: ReadonlyMap<string, DecisionRecordRow>,
): DecisionRecordRow[] {
  return row.kind === 'correction' ? followCorrection(row.corrects, byId, new Set([row.id])) : [];
}

function followCorrection(
  id: string | undefined,
  byId: ReadonlyMap<string, DecisionRecordRow>,
  seen: ReadonlySet<string>,
): DecisionRecordRow[] {
  const target = id === undefined || seen.has(id) ? undefined : byId.get(id);

  if (target === undefined) {
    return [];
  }

  const next = target.kind === 'correction' ? target.corrects : undefined;

  return [target, ...followCorrection(next, byId, new Set([...seen, target.id]))];
}
