import type { StoredRow } from '../record/read-run-rows.ts';
import { hashText } from '../record/hash-text.ts';
import { finishLimits, type FinishList } from '../state/finish-limits.ts';
import { finishReasons } from './finish-reasons.ts';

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
const MIN_SECONDS = 1;
const WORD_BREAK = /[^A-Za-z0-9]+/u;

// Why finish.json cannot be checked, or undefined when it can: it changed
// after its last revision row or has none (M6); it has no item; an id is not
// F<n> or is used twice; a command's limit lies outside 1 to 1800 seconds or
// the limits add up to more than 1800; or it leaves out a criterion of the
// plan that the reason of its last revision row does not name as removed.
export function getFormRefusal(
  read: ReadList,
  rows: readonly StoredRow[],
  plan: PlanCriteria | undefined,
): string | undefined {
  const { items } = read.list;
  const revision = rows.findLast((row) => row.kind === 'revision');

  if (revision === undefined) {
    return finishReasons.noRevision;
  }

  if (revision.fields.hash !== hashText(read.text)) {
    return finishReasons.changed(revision.n);
  }

  if (items.length === 0) {
    return finishReasons.noItem;
  }

  const badId = items.find(({ id }, index) => !ITEM_ID.test(id)
    || items.findIndex((other) => other.id === id) !== index);

  if (badId !== undefined) {
    return finishReasons.badId(badId.id);
  }

  return getLimitRefusal(read.list) ?? getCriterionRefusal(read.list, revision, plan);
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

// A criterion counts as removed when the reason of the revision row of the
// list as it is names its id as a word; a reason of an earlier list may have
// named it as added.
function getCriterionRefusal(
  list: FinishList,
  revision: StoredRow,
  plan: PlanCriteria | undefined,
): string | undefined {
  if (plan === undefined) {
    return undefined;
  }

  const { reason } = revision.fields;
  const covered = new Set(list.items.map(({ criterion }) => criterion));
  const removed = new Set(typeof reason === 'string' ? reason.split(WORD_BREAK) : []);
  const missing = plan.criteria.find((id) => !covered.has(id) && !removed.has(id));

  return missing === undefined ? undefined : finishReasons.missingCriterion(missing, plan.plan);
}
