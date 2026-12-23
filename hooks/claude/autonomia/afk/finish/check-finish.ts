import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readRunRows } from '../../../shared/afk/record/read-run-rows.ts';
import {
  DONE_OUTCOMES,
  type FinishList,
  type FinishResults,
  type ItemResult,
} from '../../../../shared/afk/finish-limits.ts';
import { getCallerGitEnv } from '../../../../shared/afk/restore/get-caller-git-env.ts';
import { RUN_FILES } from '../../../../shared/afk/get-run-directory.ts';
import type { RunState } from '../../../shared/afk/state/read-run-state.ts';
import { getItemResult } from './get-item-result.ts';
import { prepareCheck } from './prepare-check.ts';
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

// Where and when a finish check runs: the state directory, for the Bash
// guard, the ISO time, and for a check that may give up, the time until
// which it waits for another check of the run, in epoch milliseconds.
export interface FinishContext {
  readonly dataDir: string;
  readonly time: string;
  readonly waitUntil?: number;
}

// Checks the run's finish.json in the context: refuses one whose form does not hold, writing
// nothing (prepareCheck); else checks each item in order, each command judged
// by the guard and run in one environment, git's as the run sees it, each
// review on the run's branch, and writes finish-results.json with the
// context's time, the highest row number of record.jsonl it read and the
// run's stamp taken before the first item. One check of a run runs at a time,
// whether the finish program or the Stop hook starts it; a later one waits
// for the running one to end, then checks, or is busy once the context's
// waitUntil passes.
export async function checkFinish(state: RunState, context: FinishContext): Promise<FinishCheck> {
  const check = await withFinishLock(
    state.runDirectory,
    async () => checkList(state, context),
    context.waitUntil,
  );

  return check ?? { kind: 'busy' };
}

async function checkList(state: RunState, context: FinishContext): Promise<FinishCheck> {
  const rows = readRunRows(state.runDirectory);
  const prepared = prepareCheck(state, rows);

  if (prepared.kind === 'refused') {
    return prepared;
  }

  const { list, branch, stamp } = prepared;
  const { dataDir, time } = context;
  const env = getCallerGitEnv(process.env);
  const items: ItemResult[] = [];

  for (const item of list.items) {
    items.push(await getItemResult(item, { state, rows, env, dataDir, branch, time }));
  }

  const lastRow = rows.reduce((highest, { n }) => Math.max(highest, n), 0);
  const results: FinishResults = { checkedAt: time, lastRow, stamp, items };
  const path = join(state.runDirectory, RUN_FILES.results);

  writeFileSync(path, `${ JSON.stringify(results, undefined, 2) }\n`);

  return {
    kind: 'checked',
    list,
    results,
    isDone: items.every(({ outcome }) => DONE_OUTCOMES.has(outcome)),
  };
}
