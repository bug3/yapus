import { isMasterPlan, MASTER_PLAN_HEADING, readPlanSection } from './find-master-plan.ts';

// A row's state in Status; unknown when its line states none that can be
// read, and such a row is neither done nor ready.
export type PlanState = 'open' | 'done' | 'blocked' | 'unknown';

export interface PlanRow {
  // The row's id as toPlanId gives it, so S03 and S3 are one id.
  readonly id: string;
  // The row's id as the plan writes it.
  readonly label: string;
  // The ids the row's waits or needs cell names, each once, as toPlanId gives
  // them.
  readonly waitsFor: readonly string[];
  // The paths of the row's files cell, in code spans or as plain text
  // between commas (readFiles), each glob cut at its first *; undefined when
  // the cell holds no path or the table no files column.
  readonly files: readonly string[] | undefined;
  readonly state: PlanState;
}

// A row as readPlanRows reads it.
export interface WrittenRow extends PlanRow {
  // The paths of files as the cell writes them, each glob whole.
  readonly written: readonly string[] | undefined;
}

export type PlanRows =
  | { readonly kind: 'master' | 'slices'; readonly rows: readonly WrittenRow[] }
  // The plan has no Sub-plans table and, when it is no master plan, no Slices
  // table, or the table has no id column or no column for what a row waits
  // for.
  | { readonly kind: 'none' };

const SLICES_HEADING = '## Slices';
const STATUS_HEADING = '## Status';
const TABLE_ROW = '|';
// The words a header holds, in lower case: plan-writer's text names the
// columns in lower case, and a table may capitalize them.
const ID_COLUMN = 'id';
const WAITS_COLUMNS = { master: 'wait', slices: 'need' } as const;
const FILES_COLUMN = 'file';
const STATE_COLUMN = 'state';
// A cell's border: a pipe that no backslash escapes.
const CELL_BORDER = /(?<!\\)\|/u;
const CODE_SPANS = /`([^`]+)`/gu;
const GLOB = '*';
const LIST_BORDER = ',';
// A path written as plain text: one word with a dot, a slash or a star.
const PLAIN_PATH = /^[^\s]*[./*][^\s]*$/u;
// A plan id: SP or S, then its number, which leading zeros may pad.
const PLAN_ID = /^(SP|S)0*(\d+)$/u;
const WORD_BORDER = /[^A-Za-z0-9]+/u;
// A Status line besides a table row: a list item.
const LIST_ITEM = /^\s*(?:[-*+]|\d+[.)])\s/u;
const STATES: readonly PlanState[] = ['done', 'blocked', 'open'];
const DEFAULT_STATE: PlanState = 'open';
const UNKNOWN_STATE: PlanState = 'unknown';

interface WrittenId {
  readonly written: string;
  readonly id: string;
}

// The id a plan writes as S<n> or SP<n>, without the zeros that pad its
// number, so S03 and S3 give S3; undefined for any other text.
export function toPlanId(written: string): string | undefined {
  const match = PLAN_ID.exec(written.trim());

  return match === null ? undefined : `${ match[1] ?? '' }${ match[2] ?? '' }`;
}

// The rows of the plan's first table under Sub-plans in a master plan, else
// under Slices, each with its waits, its files and its state in Status
// (readStates); open with no line for it. A row whose id cell holds no plan
// id is left out. A row with fewer cells than the header, as a row still
// being written, and each of two rows whose ids are one id, as S2 and S02,
// read as unknown, so no ready result comes of them. A table with no id
// column or no column for what a row waits for gives no rows. Reads nothing
// but the text.
export function readPlanRows(planText: string): PlanRows {
  const kind = isMasterPlan(planText) ? 'master' : 'slices';
  const heading = kind === 'master' ? MASTER_PLAN_HEADING : SLICES_HEADING;
  const section = readPlanSection(planText, heading);
  const [header = [], , ...body] = readFirstTable(section);
  const idColumn = header.findIndex((cell) => cell.toLowerCase() === ID_COLUMN);

  const waitsColumn = findColumn(header, WAITS_COLUMNS[kind]);

  if (idColumn === -1 || waitsColumn === -1) {
    return { kind: 'none' };
  }

  const filesColumn = findColumn(header, FILES_COLUMN);
  const states = readStates(planText);
  const rows = body.flatMap((cells) => {
    const [first] = readIds(cells[idColumn] ?? '');

    if (first === undefined) {
      return [];
    }

    const written = readFiles(cells[filesColumn] ?? '');

    return [{
      id: first.id,
      label: first.written,
      waitsFor: [...new Set(readIds(cells[waitsColumn] ?? '').map(({ id }) => id))],
      files: written?.map(cutGlob),
      written,
      state: cells.length < header.length ? UNKNOWN_STATE : states.get(first.id) ?? DEFAULT_STATE,
    }];
  });
  const counts = new Map<string, number>();

  for (const { id } of rows) {
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }

  return {
    kind,
    rows: rows.map((row) => ((counts.get(row.id) ?? 0) > 1
      ? { ...row, state: UNKNOWN_STATE }
      : row)),
  };
}

// The cells of the section's first run of table rows.
function readFirstTable(section: readonly string[]): string[][] {
  const isRow = (line: string): boolean => line.trimStart().startsWith(TABLE_ROW);
  const start = section.findIndex(isRow);

  if (start === -1) {
    return [];
  }

  const rest = section.slice(start);
  const end = rest.findIndex((line) => !isRow(line));

  return (end === -1 ? rest : rest.slice(0, end)).map(readCells);
}

function readCells(line: string): string[] {
  return line.trim().replace(/^\|/u, '').replace(/(?<!\\)\|$/u, '').split(CELL_BORDER)
    .map((cell) => cell.trim());
}

function findColumn(header: readonly string[], word: string): number {
  return header.findIndex((cell) => cell.toLowerCase().includes(word));
}

// The plan ids the text writes, in order, each with the form it is written in.
function readIds(text: string): WrittenId[] {
  return text.split(WORD_BORDER).flatMap((written) => {
    const id = toPlanId(written);

    return id === undefined ? [] : [{ written, id }];
  });
}

// The files of a cell as it writes them: its code spans, or
// with none the parts of the cell between commas when each is one word that
// holds a dot, a slash or a star, as a path does; undefined for any other
// cell, such as "the docs" or "none".
function readFiles(cell: string): string[] | undefined {
  const spans = [...cell.matchAll(CODE_SPANS)].map((match) => match[1] ?? '');
  const parts = cell.split(LIST_BORDER).map((part) => part.trim());

  if (spans.length > 0) {
    return spans;
  }

  return parts.every((part) => PLAIN_PATH.test(part)) ? parts : undefined;
}

function cutGlob(path: string): string {
  return path.split(GLOB)[0] ?? '';
}

// The state of each row id Status names, read once, the first line of an id
// standing. When the first table row or list item of Status opens a table
// that has an id and a state column, that table's rows alone are read, each
// by the first word of its state cell. Else each table row or list item is
// read by its first id and the first word after it. That word is done,
// blocked or open in any case, or the state is unknown, so
// "feat/done-count" or "S1 is not done" never reads as done.
function readStates(planText: string): ReadonlyMap<string, PlanState> {
  const section = readPlanSection(planText, STATUS_HEADING);
  const lines = section
    .filter((line) => line.trimStart().startsWith(TABLE_ROW) || LIST_ITEM.test(line));
  const isTableFirst = lines[0]?.trimStart().startsWith(TABLE_ROW) === true;
  const [header = [], , ...body] = isTableFirst ? readFirstTable(section) : [];
  const idColumn = header.findIndex((cell) => cell.toLowerCase() === ID_COLUMN);
  const stateColumn = findColumn(header, STATE_COLUMN);
  const read = idColumn === -1 || stateColumn === -1
    ? lines.map((line) => {
      const words = line.split(WORD_BORDER).filter((word) => word !== '');
      const at = words.findIndex(isPlanId);

      return { id: toPlanId(words[at] ?? ''), word: words[at + 1] };
    })
    : body.map((cells) => ({
      id: readIds(cells[idColumn] ?? '')[0]?.id,
      word: (cells[stateColumn] ?? '').split(WORD_BORDER).find((word) => word !== ''),
    }));
  const states = new Map<string, PlanState>();

  for (const { id, word } of read) {
    if (id !== undefined && !states.has(id)) {
      states.set(id, STATES.find((state) => state === word?.toLowerCase()) ?? UNKNOWN_STATE);
    }
  }

  return states;
}

function isPlanId(word: string): boolean {
  return toPlanId(word) !== undefined;
}
