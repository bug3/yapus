import type {
  AgreementRow,
  BoxForm,
  ConfirmationRow,
  DecisionRecordRow,
  LessonRow,
} from '../../../../shared/decisions/decision-row-kinds.ts';

// The classes a search shows, strongest first: the person's corrections;
// answers that left the shown recommendation or were the person's own words;
// picks with no recommendation shown; last, answers that took the shown
// recommendation, which say little.
export const SEARCH_CLASSES = ['correction', 'dissent', 'pick', 'weak'] as const;

export type SearchClass = (typeof SEARCH_CLASSES)[number];

// A row a search may show: a confirmation is shown through the model row it
// confirms, and neither the person's ok to an agreement, which approves one
// text, nor a lesson, the disposition of another row, is a precedent.
export type ShownRow = Exclude<DecisionRecordRow, ConfirmationRow | AgreementRow | LessonRow>;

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
// the row a confirmation it names confirms. Of the corrections and
// confirmations of one decision, named directly or through a chain, the
// newest is the person's answer: a correction stands in place of that
// decision and of the older corrections, which the person took back; a
// confirmation shows the decision as confirmed and leaves its corrections
// out.
export function classifyDecisions(rows: readonly DecisionRecordRow[]): ShownDecision[] {
  const byId = new Map(rows.map((row) => [row.id, row]));
  const replaced = getReplaced(rows, byId);
  const correctedIds = new Set([...replaced.values()].flat());
  const confirmedIds = new Set(rows.flatMap((row) =>
    (row.kind === 'confirmation' ? [row.confirms] : [])));

  return rows.flatMap((row) => {
    if (
      row.kind === 'confirmation' || row.kind === 'agreement' || row.kind === 'lesson'
      || correctedIds.has(row.id)
    ) {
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

// The ids each newest answer stands in place of, by that answer's id. The
// corrections and confirmations aimed at one decision, the row at the end of
// their chains (a correction may name a correction, and a confirmation leads
// on to the row it confirms), are the person's answers to it, and the newest
// decides: the latest time, of rows of one time the later in the record, as
// the search orders them. A newest correction stands in place of every id on
// the chains the decision's corrections name, then of the older corrections,
// newest first, its own id aside. A newest confirmation, never shown itself,
// stands in place of the same ids but the decision, which shows as
// confirmed.
function getReplaced(
  rows: readonly DecisionRecordRow[],
  byId: ReadonlyMap<string, DecisionRecordRow>,
): Map<string, string[]> {
  const chained = rows.flatMap((row) => {
    const next = getNextId(row);

    return next === undefined ? [] : [{ row, chain: getChain(next, byId, []) }];
  });
  const byDecision = Map.groupBy(chained, ({ chain }) => chain.at(-1));

  return new Map([...byDecision.entries()].flatMap(([decision, answers]): [string, string[]][] => {
    const newestFirst = [...answers].reverse()
      .sort((left, right) => Date.parse(right.row.time) - Date.parse(left.row.time));
    const [newest] = newestFirst;
    const corrections = newestFirst.filter(({ row }) => row.kind === 'correction');
    const ids = [
      ...corrections.flatMap(({ chain }) => chain),
      ...corrections.map(({ row }) => row.id),
    ];

    if (newest === undefined) {
      return [];
    }

    const shown = newest.row.kind === 'confirmation' ? decision : newest.row.id;

    return [[newest.row.id, [...new Set(ids)].filter((id) => id !== shown)]];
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
