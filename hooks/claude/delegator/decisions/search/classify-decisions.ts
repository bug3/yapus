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
// stands in place of: the row it names first and the rows on from it, a
// correction it names followed by what that names and a confirmation by the
// row it confirms, then the rest of that decision's chains and its older
// corrections.
export interface ShownDecision {
  readonly row: ShownRow;
  readonly searchClass: SearchClass;
  readonly corrected: readonly DecisionRecordRow[];
}

// Every row a search may show, in the record's order, with its class. A
// model row is shown only once the person confirmed it, as a weak answer,
// since the person saw the model's choice and kept it. A row a correction
// names is not shown: the correction stands in its place, and in place of
// the row a confirmation it names confirms. Of several corrections of one
// decision, named directly or through a chain of corrections, the newest
// stands in place of that decision and of the older ones, which the person
// took back.
export function classifyDecisions(rows: readonly DecisionRecordRow[]): ShownDecision[] {
  const byId = new Map(rows.map((row) => [row.id, row]));
  const replaced = getReplaced(rows, byId);
  const correctedIds = new Set([...replaced.values()].flat());
  const confirmedIds = new Set(rows.flatMap((row) =>
    (row.kind === 'confirmation' ? [row.confirms] : [])));

  return rows.flatMap((row) => {
    if (row.kind === 'confirmation' || correctedIds.has(row.id)) {
      return [];
    }

    const searchClass = getSearchClass(row, confirmedIds);

    return searchClass === undefined
      ? []
      : [{ row, searchClass, corrected: getCorrected(row, byId, replaced) }];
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

// The ids each correction stands in place of, by the correction's id: for
// the newest correction of a decision, every id on the chains the
// corrections of that decision name, then the older corrections, newest
// first, its own id aside. A decision is the row at the end of a chain: a
// correction may name a correction, and a confirmation leads on to the row
// it confirms. Newest is the latest time, of rows of one time the later in
// the record, as the search orders them.
function getReplaced(
  rows: readonly DecisionRecordRow[],
  byId: ReadonlyMap<string, DecisionRecordRow>,
): Map<string, string[]> {
  const chained = rows.flatMap((row) => (row.kind === 'correction' && row.corrects !== undefined
    ? [{ row, chain: getChain(row.corrects, byId, []) }]
    : []));
  const byDecision = Map.groupBy(chained, ({ chain }) => chain.at(-1));

  return new Map([...byDecision.values()].flatMap((corrections): [string, string[]][] => {
    const newestFirst = [...corrections].reverse()
      .sort((left, right) => Date.parse(right.row.time) - Date.parse(left.row.time));
    const [newest, ...older] = newestFirst;
    const ids = [...newestFirst.flatMap(({ chain }) => chain), ...older.map(({ row }) => row.id)];

    return newest === undefined
      ? []
      : [[newest.row.id, [...new Set(ids)].filter((id) => id !== newest.row.id)]];
  }));
}

// The ids from the one given to the row at the end of its chain, following
// each correction's link and each confirmation's confirmed row; an id the
// record does not hold, or a link back to an id already met, ends it.
function getChain(
  id: string,
  byId: ReadonlyMap<string, DecisionRecordRow>,
  before: readonly string[],
): string[] {
  const chain = [...before, id];
  const next = getNextId(byId.get(id));

  return next === undefined || chain.includes(next) ? chain : getChain(next, byId, chain);
}

function getNextId(row: DecisionRecordRow | undefined): string | undefined {
  if (row?.kind === 'correction') {
    return row.corrects;
  }

  return row?.kind === 'confirmation' ? row.confirms : undefined;
}

// The rows a correction stands in place of, those the record holds.
function getCorrected(
  row: ShownRow,
  byId: ReadonlyMap<string, DecisionRecordRow>,
  replaced: ReadonlyMap<string, readonly string[]>,
): DecisionRecordRow[] {
  return (replaced.get(row.id) ?? []).flatMap((id) => {
    const target = byId.get(id);

    return target === undefined ? [] : [target];
  });
}
