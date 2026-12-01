// The seconds a finish command may run: the default, the most for one item
// and the most for all items together, so one finish check ends well before
// the Stop hook's timeout of 3600. A Stop hook whose check first waits for a
// running one can pass it when both lists take close to their limits; the
// stop is then let through.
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

// A review by delegator:diff-reviewer of the diff of the paths, globs from
// the project root, since the restore point.
export interface ReviewCheck {
  readonly kind: 'review';
  readonly paths: readonly string[];
}

// An item of the finish list, F1 to Fn, with the id of the plan's acceptance
// criterion it checks, when it checks one.
export interface FinishItem {
  readonly id: string;
  readonly text: string;
  readonly criterion?: string;
  readonly check: CommandCheck | ReviewCheck;
}

// Something the person said to leave alone, with the globs it covers.
export interface Fence {
  readonly text: string;
  readonly paths: readonly string[];
}

// finish.json.
export interface FinishList {
  readonly items: readonly FinishItem[];
  readonly fences: readonly Fence[];
}

export type Outcome = 'pass' | 'fail' | 'timeout' | 'guarded' | 'held' | 'unjudged';

// An item's outcome, with the exit code and the last output lines of a
// command that ran.
export interface ItemResult {
  readonly id: string;
  readonly outcome: Outcome;
  readonly exitCode?: number;
  readonly tail?: string;
}

// finish-results.json: the last finish check, with the tree stamp it ran on.
export interface FinishResults {
  readonly checkedAt: string;
  readonly stamp: string;
  readonly items: readonly ItemResult[];
}
