import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readFinishList } from '../record/read-finish-list.ts';
import { readRunRows } from '../record/read-run-rows.ts';
import type { FinishList, FinishResults, ItemResult } from '../state/finish-limits.ts';
import { getCallerGitEnv } from '../state/get-caller-git-env.ts';
import { RUN_FILES } from '../state/get-run-directory.ts';
import { getTreeStamp } from '../state/get-tree-stamp.ts';
import type { RunState } from '../state/read-run-state.ts';
import { getFormRefusal, type PlanCriteria } from './get-form-refusal.ts';
import { getItemResult } from './get-item-result.ts';
import { readPlanCriteria } from './read-plan-criteria.ts';
import { withFinishLock } from './with-finish-lock.ts';

// The finish check's answer: another check of the run ran past the wait,
// why finish.json cannot be checked, or the results it wrote, and whether
// every item passes or is held.
export type FinishCheck =
  | { readonly kind: 'busy' }
  | { readonly kind: 'refused'; readonly cause: string }
  | {
    readonly kind: 'checked';
    readonly list: FinishList;
    readonly results: FinishResults;
    readonly isDone: boolean;
  };

// Where and when a finish check runs: the plugin's data directory, for the
// Bash guard, the ISO time, and for a check that may give up, the time until
// which it waits for another check of the run, in epoch milliseconds.
export interface FinishContext {
  readonly dataDir: string;
  readonly time: string;
  readonly waitUntil?: number;
}

// Checks the run's finish.json in the context: refuses one whose form does not hold, writing
// nothing; else checks each item in order, each command judged by the guard
// and run in one environment, git's as the run sees it, and writes
// finish-results.json with the tree stamp taken before the first item. One
// check of a run runs at a time, whether the finish program or the Stop hook
// starts it; a later one waits for the running one to end, then checks, or
// is busy once the context's waitUntil passes.
export async function checkFinish(state: RunState, context: FinishContext): Promise<FinishCheck> {
  const check = await withFinishLock(
    state.runDirectory,
    async () => checkList(state, context),
    context.waitUntil,
  );

  return check ?? { kind: 'busy' };
}

async function checkList(state: RunState, context: FinishContext): Promise<FinishCheck> {
  const { runDirectory, projectRoot } = state;
  const { dataDir, time } = context;
  const read = readFinishList(runDirectory);

  if (read.kind === 'failure') {
    return { kind: 'refused', cause: read.reason };
  }

  const rows = readRunRows(runDirectory);
  const cause = getFormRefusal(read, rows, getRequiredCriteria(state, read.list));

  if (cause !== undefined) {
    return { kind: 'refused', cause };
  }

  const stamp = getTreeStamp(projectRoot);
  const env = getCallerGitEnv(process.env);
  const items: ItemResult[] = [];

  for (const item of read.list.items) {
    items.push(await getItemResult(item, { state, rows, env, dataDir }));
  }

  const results: FinishResults = { checkedAt: time, stamp, items };
  const path = join(runDirectory, RUN_FILES.results);

  writeFileSync(path, `${ JSON.stringify(results, undefined, 2) }\n`);

  return {
    kind: 'checked',
    list: read.list,
    results,
    isDone: items.every(({ outcome }) => outcome === 'pass' || outcome === 'held'),
  };
}

// The plan whose criteria the list must cover. A candidate plan, the newest
// one when the prompt log names none, binds the list only once the run takes
// it, that is once an item names one of its criteria; until then the run may
// have no plan, as the run text lets it record.
function getRequiredCriteria(state: RunState, list: FinishList): PlanCriteria | undefined {
  const { plan, planSource, projectRoot } = state;

  if (plan === undefined) {
    return undefined;
  }

  const criteria = readPlanCriteria(projectRoot, plan);
  const isTaken = planSource !== 'candidate'
    || list.items.some(({ criterion }) => criterion !== undefined && criteria.includes(criterion));

  return isTaken ? { plan, criteria } : undefined;
}
