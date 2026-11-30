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

// The finish check's answer: why finish.json cannot be checked, or the
// results it wrote, and whether every item passes or is held.
export type FinishCheck =
  | { readonly kind: 'refused'; readonly cause: string }
  | {
    readonly kind: 'checked';
    readonly list: FinishList;
    readonly results: FinishResults;
    readonly isDone: boolean;
  };

// Checks the run's finish.json at the ISO time (W4), with the plugin's data
// directory for the Bash guard: refuses one whose form does not hold, writing
// nothing; else checks each item in order, each command judged by the guard
// and run in one environment, git's as the run sees it (M12), and writes
// finish-results.json with the tree stamp taken before the first item.
export async function checkFinish(
  state: RunState,
  dataDir: string,
  time: string,
): Promise<FinishCheck> {
  const { runDirectory, projectRoot } = state;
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
