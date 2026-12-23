import { maskApiKeys } from '../guard/bash/get-money-skip.ts';
import type { FinishItem } from '../../../../shared/afk/finish-limits.ts';

// A row of the run's record as its number, its kind and every field.
export interface RecordedRow {
  readonly n: number;
  readonly kind: string;
  readonly fields: Readonly<Record<string, unknown>>;
}

// The cause of a refusal an item may be held on; the others, critical-path,
// not-literal and extract-target, name a retry with a narrower path, literal
// paths or another target.
export const HOLD_CAUSE = 'size';

// An item of finish.json, and whether the guard keeps its check from running:
// for the finish check, a skip row of its command or the guard's verdict on
// it; for the record program, the item's outcome in the last finish check.
export interface HeldItem {
  readonly item: FinishItem;
  readonly isGuarded: boolean;
}

// Why row n of the rows cannot hold the item, or undefined when it can: only
// a command item whose check the guard keeps from running is held, and only
// on a row the guard wrote for that item's own check command, a skip or a
// refusal for the size of its copies. A row holds the command as called or,
// as the door writes it, with an API key's value masked. An item that
// cannot pass without another skipped step is revised first so that step is
// its check. The finish check counts a hold row and the record program writes
// one by this one rule.
export function getHoldRefusal(
  held: HeldItem,
  n: number,
  rows: readonly RecordedRow[],
): string | undefined {
  const { id, check } = held.item;
  const row = rows.find((candidate) => candidate.n === n);
  const named = `row ${ String(n) }`;

  if (check.kind === 'time-used') {
    return `${ id } waits for the run's time alone, which no guard keeps from it, so it is never `
      + 'held; go on with its goal';
  }

  if (check.kind === 'review') {
    return `${ id } is a review item, which is never held; revise finish.json so the step it `
      + 'cannot pass without is its check, run the finish check, then hold it';
  }

  if (row === undefined) {
    return `${ named } does not exist; hold an item only on a guard's skip or refuse row`;
  }

  if (row.kind === 'refuse' && row.fields.cause !== HOLD_CAUSE) {
    return `${ named } is a refusal whose reason names a retry; retry the step as it says`;
  }

  if (row.kind !== 'skip' && row.kind !== 'refuse') {
    return `${ named } is a ${ row.kind } row; hold an item only on a skip or refuse row`;
  }

  const { command } = row.fields;

  if (command !== check.command && command !== maskApiKeys(check.command)) {
    return `${ named } records another command than the check of ${ id }; revise finish.json so `
      + `that step is the check of ${ id }, run the finish check, then hold it on a row of its `
      + 'check';
  }

  return held.isGuarded
    ? undefined
    : `the guard lets the check of ${ id } run, and an item is held only while the guard keeps `
      + `its check from running; repair what makes ${ id } fail`;
}
