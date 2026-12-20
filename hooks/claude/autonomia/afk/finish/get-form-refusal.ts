import type { StoredRow } from '../../../shared/afk/record/read-run-rows.ts';
import { hashText } from '../../../../shared/files/hash-text.ts';
import { finishLimits, type FinishList } from '../../../../shared/afk/finish-limits.ts';
import { finishReasons } from './finish-reasons.ts';
import { getListBase } from '../record/judge/get-list-base.ts';

// finish.json as read, with the text its revision rows hash.
export interface ReadList {
  readonly list: FinishList;
  readonly text: string;
}

// The plan the run works to, <YYYY-MM>/<topic>, and its criteria's ids.
export interface PlanCriteria {
  readonly plan: string;
  readonly criteria: readonly string[];
}

const ITEM_ID = /^F[1-9]\d*$/u;
const GOAL_ID = /^G[1-9]\d*$/u;
const MIN_SECONDS = 1;
const WORD_BREAK = /[^A-Za-z0-9]+/u;

// Why finish.json cannot be checked, or undefined when it can: it changed
// after its last revision row or has none, getListRefusal refuses its list
// with the reasons of its revision rows, or getGoalsRefusal refuses it.
export function getFormRefusal(
  read: ReadList,
  rows: readonly StoredRow[],
  plan: PlanCriteria | undefined,
): string | undefined {
  const revision = rows.findLast((row) => row.kind === 'revision');

  if (revision === undefined) {
    return finishReasons.noRevision;
  }

  if (revision.fields.hash !== hashText(read.text)) {
    return finishReasons.changed(revision.n);
  }

  return getListRefusal(read.list, getRevisionReasons(rows), plan)
    ?? getGoalsRefusal(read.list, rows);
}

// Why the list cannot stand beside the record's base (getListBase), its
// revision 0 or, after a revision 0 an older version wrote without a text,
// its first revision that keeps a list naming goals, or undefined when it
// can: its goals differ from those of the list the base keeps, by id, text
// or order, where no goals and an empty goals field are the same. Before a
// base exists, its goals must be of their form (getGoalFormRefusal), so that
// the goals frozen with the base are; goals a base already holds are not
// checked for their form, since a run whose base an older version recorded
// could then neither keep nor change them. A base whose text does not read
// is not compared.
export function getGoalsRefusal(
  list: FinishList,
  rows: readonly StoredRow[],
): string | undefined {
  const base = getListBase(rows.filter((row) => row.kind === 'revision'));

  if (base === undefined) {
    return getGoalFormRefusal(list);
  }

  return base.list === undefined || toGoalsKey(base.list) === toGoalsKey(list)
    ? undefined
    : finishReasons.goalsChanged(base.row.n);
}

function toGoalsKey(list: FinishList): string {
  return JSON.stringify((list.goals ?? []).map(({ id, text }) => [id, text]));
}

// The reasons of the revision rows, in the rows' order.
export function getRevisionReasons(rows: readonly StoredRow[]): readonly string[] {
  return rows.flatMap(({ kind, fields }) => kind === 'revision'
    && typeof fields.reason === 'string' ? [fields.reason] : []);
}

// Why a finish list cannot be checked whatever its revision rows hash, or
// undefined when it can: it has no item; an id is not F<n> or is used twice;
// a command's limit lies outside 1 to 1800 seconds or the limits add up to
// more than 1800; or it leaves out a criterion of the plan that none of the
// revisions' reasons names as removed.
export function getListRefusal(
  list: FinishList,
  reasons: readonly string[],
  plan: PlanCriteria | undefined,
): string | undefined {
  const { items } = list;

  if (items.length === 0) {
    return finishReasons.noItem;
  }

  const badId = items.find(({ id }, index) => !ITEM_ID.test(id)
    || items.findIndex((other) => other.id === id) !== index);

  if (badId !== undefined) {
    return finishReasons.badId(badId.id);
  }

  return getLimitRefusal(list) ?? getCriterionRefusal(list, reasons, plan);
}

// Why the goals of the list cannot stand, or undefined when they can: an id
// is not G<n>, with no padding, or two goals share it, so that a review's
// G1 names one goal; or a goal's text is blank. The reasons are kept here,
// the one file that gives them.
export function getGoalFormRefusal(list: FinishList): string | undefined {
  const goals = list.goals ?? [];
  const badId = goals.find(({ id }, index) => !GOAL_ID.test(id)
    || goals.findIndex((other) => other.id === id) !== index);
  const blank = goals.find(({ text }) => text.trim() === '');

  if (badId !== undefined) {
    return `"${ badId.id }" is not a goal id of the form G<n> used once; give each goal its own `
      + 'id, G1 to Gn';
  }

  return blank === undefined
    ? undefined
    : `goal ${ blank.id } has no text; write in it the goal of the handover in the person's `
      + 'own words';
}

function getLimitRefusal(list: FinishList): string | undefined {
  let total = 0;

  for (const { id, check } of list.items) {
    if (check.kind === 'command') {
      const seconds = check.limitSeconds;

      if (!(seconds >= MIN_SECONDS && seconds <= finishLimits.maxSeconds)) {
        return finishReasons.limit(id, seconds);
      }

      total += seconds;
    }
  }

  return total > finishLimits.maxTotalSeconds ? finishReasons.total(total) : undefined;
}

// A criterion counts as removed once the reason of any revision names its id
// as a word, so a removal holds in every later revision and naming one
// criterion never takes back another. The cost: a reason that named a
// criterion as added also lets a later list leave it out.
function getCriterionRefusal(
  list: FinishList,
  reasons: readonly string[],
  plan: PlanCriteria | undefined,
): string | undefined {
  if (plan === undefined) {
    return undefined;
  }

  const covered = new Set(list.items.map(({ criterion }) => criterion));
  const removed = new Set(reasons.flatMap((reason) => reason.split(WORD_BREAK)));
  const missing = plan.criteria.find((id) => !covered.has(id) && !removed.has(id));

  return missing === undefined ? undefined : finishReasons.missingCriterion(missing, plan.plan);
}
