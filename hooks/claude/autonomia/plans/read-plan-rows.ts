import { isMasterPlan, MASTER_PLAN_HEADING, readPlanSection } from './find-master-plan.ts';

export type PlanState = 'open' | 'done' | 'blocked';

export interface PlanRow {
  // The row's id as toPlanId gives it, so S03 and S3 are one id.
  readonly id: string;
  // The row's id as the plan writes it.
  readonly label: string;
  // The ids the row's waits or needs cell names, each once, as toPlanId gives
  // them.
  readonly waitsFor: readonly string[];
  // The code spans of the row's files cell, each glob cut at its first *;
  // undefined when the cell holds no code span or the table no files column.
  readonly files: readonly string[] | undefined;
  readonly state: PlanState;
}

export type PlanRows =
  | { readonly kind: 'master' | 'slices'; readonly rows: readonly PlanRow[] }
  // The plan has no Sub-plans table and, when it is no master plan, no Slices
  // table.
  | { readonly kind: 'none' };

const SLICES_HEADING = '## Slices';
const STATUS_HEADING = '## Status';
const TABLE_ROW = '|';
// The words a header holds, in lower case: plan-writer's text names the
// columns in lower case, and a table may capitalize them.
const ID_COLUMN = 'id';
const WAITS_COLUMNS = { master: 'wait', slices: 'need' } as const;
const FILES_COLUMN = 'file';
// A cell's border: a pipe that no backslash escapes.
const CELL_BORDER = /(?<!\\)\|/u;
const CODE_SPANS = /`([^`]+)`/gu;
const GLOB = '*';
// A plan id: SP or S, then its number, which leading zeros may pad.
const PLAN_ID = /^(SP|S)0*(\d+)$/u;
const WORD_BORDER = /[^A-Za-z0-9]+/u;
// A Status line besides a table row: a list item.
const LIST_ITEM = /^\s*(?:[-*+]|\d+[.)])\s/u;
const STATES: readonly PlanState[] = ['done', 'blocked', 'open'];
const DEFAULT_STATE: PlanState = 'open';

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
// under Slices, each with its waits, its files and its state in Status: the
// first table row or list item there whose first id is the row's id, and in
// it the first of done, blocked or open; open with no such line or word. A
// row whose id cell holds no plan id is left out. Reads nothing but the text.
export function readPlanRows(planText: string): PlanRows {
  const kind = isMasterPlan(planText) ? 'master' : 'slices';
  const heading = kind === 'master' ? MASTER_PLAN_HEADING : SLICES_HEADING;
  const section = readPlanSection(planText, heading);
  const [header = [], , ...body] = readFirstTable(section);
  const idColumn = header.findIndex((cell) => cell.toLowerCase() === ID_COLUMN);

  if (idColumn === -1) {
    return { kind: 'none' };
  }

  const waitsColumn = findColumn(header, WAITS_COLUMNS[kind]);
  const filesColumn = findColumn(header, FILES_COLUMN);
  const states = readStates(planText);
  const rows = body.flatMap((cells) => {
    const [first] = readIds(cells[idColumn] ?? '');

    if (first === undefined) {
      return [];
    }

    return [{
      id: first.id,
      label: first.written,
      waitsFor: [...new Set(readIds(cells[waitsColumn] ?? '').map(({ id }) => id))],
      files: readFiles(cells[filesColumn] ?? ''),
      state: states.get(first.id) ?? DEFAULT_STATE,
    }];
  });

  return { kind, rows };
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

function readFiles(cell: string): string[] | undefined {
  const spans = [...cell.matchAll(CODE_SPANS)]
    .map((match) => (match[1] ?? '').split(GLOB)[0] ?? '');

  return spans.length === 0 ? undefined : spans;
}

// The state of each row id Status names, read once: by the first table row
// or list item whose first id is the row's id.
function readStates(planText: string): ReadonlyMap<string, PlanState> {
  const states = new Map<string, PlanState>();
  const status = readPlanSection(planText, STATUS_HEADING)
    .filter((line) => line.trimStart().startsWith(TABLE_ROW) || LIST_ITEM.test(line));

  for (const words of status.map((line) => line.split(WORD_BORDER))) {
    const id = toPlanId(words.find(isPlanId) ?? '');

    if (id !== undefined && !states.has(id)) {
      states.set(id, words
        .map((word) => STATES.find((state) => state === word.toLowerCase()))
        .find((state) => state !== undefined) ?? DEFAULT_STATE);
    }
  }

  return states;
}

function isPlanId(word: string): boolean {
  return toPlanId(word) !== undefined;
}
