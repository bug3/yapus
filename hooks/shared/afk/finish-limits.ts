// The seconds a finish command may run: the default, the most for one item
// and the most for all items together, so a finish check ends well before
// the Stop hook's timeout of 3600, and the hook waits for another check of
// the run only as long as leaves room for its own.
export const finishLimits = {
  defaultSeconds: 600,
  maxSeconds: 1800,
  maxTotalSeconds: 1800,
} as const;

// A command run from the project root, passing on exit 0 within its limit.
export interface CommandCheck {
  readonly kind: 'command';
  readonly command: string;
  readonly limitSeconds: number;
}

// A review by the diff reviewer of the diff of the paths, globs from the
// project root, since the restore point.
export interface ReviewCheck {
  readonly kind: 'review';
  readonly paths: readonly string[];
}

// A check of the run's clock: it passes in the run's last part alone, so a
// goal that asks for the time left is not reached while the run still has it.
// It holds no field, so no list can give it a second way to pass.
export interface TimeCheck {
  readonly kind: 'time-used';
}

// An item of the finish list, F1 to Fn, with the id of the plan's acceptance
// criterion it checks, when it checks one.
export interface FinishItem {
  readonly id: string;
  readonly text: string;
  readonly criterion?: string;
  readonly check: CommandCheck | ReviewCheck | TimeCheck;
}

// Something the person said to leave alone, with the globs it covers.
export interface Fence {
  readonly text: string;
  readonly paths: readonly string[];
}

// A goal of the handover, G1 to Gn, in the person's own words.
export interface Goal {
  readonly id: string;
  readonly text: string;
}

// finish.json, with the short name of the branch the run's commits land on
// when the run names one, and the goals of the handover when it names them,
// which a list written by an older version lacks.
export interface FinishList {
  readonly branch?: string;
  readonly goals?: readonly Goal[];
  readonly items: readonly FinishItem[];
  readonly fences: readonly Fence[];
}

export type Outcome = 'pass' | 'fail' | 'timeout' | 'guarded' | 'held' | 'asked' | 'unjudged';

// The outcomes of an item that needs no answer of the person to finish, so
// no ask holds it.
export const DONE_OUTCOMES: ReadonlySet<Outcome> = new Set(['pass', 'held']);

// The outcomes of an item's own check that an ask hides: those that neither
// pass nor are held.
export type AskedFrom = Exclude<Outcome, 'pass' | 'held' | 'asked'>;

// An item's outcome, with the exit code and the last output lines of a
// command that ran, and for an asked item the outcome of its own check, which
// a result written before the check kept it lacks.
export interface ItemResult {
  readonly id: string;
  readonly outcome: Outcome;
  readonly askedFrom?: AskedFrom;
  readonly exitCode?: number;
  readonly tail?: string;
}

// finish-results.json: the last finish check, with the ISO time it started,
// the tree stamp it ran on and the highest row number n of record.jsonl it
// read, 0 when it read none, which results written by an older version
// lack.
export interface FinishResults {
  readonly checkedAt: string;
  readonly lastRow?: number;
  readonly stamp: string;
  readonly items: readonly ItemResult[];
}

// Whether a row of record.jsonl comes after the finish check of the results,
// so the check did not judge it: its number is above lastRow, or, in results
// that lack lastRow, its ISO time is later than checkedAt, where a time that
// is not a string or does not parse is not after. Each row's number is one
// past the highest in the file, given under the record's lock, so the number
// tells the rows the check read where the times, taken before that lock, do
// not.
export function isAfterCheck(
  results: FinishResults,
  row: { readonly n: number; readonly time: unknown },
): boolean {
  const { lastRow, checkedAt } = results;
  const { n, time } = row;

  if (lastRow !== undefined) {
    return n > lastRow;
  }

  return typeof time === 'string' && Date.parse(time) > Date.parse(checkedAt);
}
